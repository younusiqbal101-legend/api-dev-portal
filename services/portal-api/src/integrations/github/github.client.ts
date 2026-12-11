/**
 * Commits generated artifacts to the APIM repository as a single commit on a feature branch,
 * using the Git Data API (blobs -> tree -> commit -> ref). Works with GitHub.com and GitHub Enterprise.
 * (For Bitbucket, implement the same interface: commitFiles / ensurePullRequest.)
 */
import { Octokit } from '@octokit/rest';
import crypto from 'node:crypto';
import { config, isMock } from '../../config';
import { logger } from '../../common/logger';
import type { GeneratedFile } from '../../modules/generator/xml';
import { stalePaths } from './prune';

export interface CommitResult {
  branch: string;
  commitSha: string;
  url: string;
  filesChanged: number;
}

class GitHubClient {
  private octokit = new Octokit({ auth: config.github.token, baseUrl: config.github.apiUrl });
  private repo = { owner: config.github.owner, repo: config.github.repo };

  get cloneUrl() {
    const host = config.github.apiUrl.includes('api.github.com') ? 'https://github.com' : config.github.apiUrl.replace(/\/api\/v3\/?$/, '');
    return `${host}/${this.repo.owner}/${this.repo.repo}.git`;
  }

  private defaultBranchCache?: { name: string; at: number };

  /** The repository's default branch as configured in GitHub (main, master, …). Cached for 5 minutes. */
  async defaultBranch(): Promise<string> {
    if (isMock('github')) return config.github.baseBranch;
    if (this.defaultBranchCache && Date.now() - this.defaultBranchCache.at < 300_000) return this.defaultBranchCache.name;
    const { data } = await this.octokit.repos.get(this.repo);
    this.defaultBranchCache = { name: data.default_branch as string, at: Date.now() };
    return this.defaultBranchCache.name;
  }

  private async exists(path: string, ref: string): Promise<boolean> {
    try {
      await this.octokit.repos.getContent({ ...this.repo, path, ref });
      return true;
    } catch (e: any) {
      if (e.status === 404) return false;
      throw e;
    }
  }

  async health() {
    const { data: repo } = await this.octokit.repos.get(this.repo);
    let baseBranch = true;
    try {
      await this.octokit.repos.getBranch({ ...this.repo, branch: config.github.baseBranch });
    } catch (e: any) {
      if (e.status !== 404) throw e;
      baseBranch = false;
    }
    const pipelines: string[] = [];
    for (const kind of ['proxy', 'sharedflow', 'targetserver', 'kvm', 'truststore', 'release-prod', 'release-branch']) {
      try {
        if (baseBranch) await this.octokit.repos.getContent({ ...this.repo, path: `ci/Jenkinsfile.${kind}`, ref: config.github.baseBranch });
        else pipelines.push(kind);
      } catch (e: any) {
        if (e.status !== 404) throw e;
        pipelines.push(kind);
      }
    }
    if (baseBranch && !pipelines.includes('release-prod')) {
      try {
        await this.octokit.repos.getContent({ ...this.repo, path: 'ci/scripts/apigee-deploy.sh', ref: config.github.baseBranch });
      } catch (e: any) {
        if (e.status !== 404) throw e;
        pipelines.push('scripts/apigee-deploy.sh');
      }
    }
    return {
      fullName: repo.full_name as string,
      canPush: !!repo.permissions?.push,
      baseBranch,
      defaultBranch: repo.default_branch as string,
      // production releases come from the default branch, so portal PRs should target it
      baseIsDefault: repo.default_branch === config.github.baseBranch,
      missingPipelines: pipelines,
    };
  }

  /**
   * @param opts.prune folder prefixes (ending in "/") the files fully replace: anything already on the branch
   *                   below them that is not in `files` is deleted in the same commit.
   */
  /** opts.remove: exact paths to delete (ignored when they do not exist). */
  async commitFiles(branch: string, files: GeneratedFile[], message: string, opts: { prune?: string[]; remove?: string[] } = {}): Promise<CommitResult> {
    const prune = opts.prune ?? [];
    if (isMock('github')) {
      const sha = crypto.createHash('sha1').update(files.map((f) => f.path + f.content).join()).digest('hex');
      logger.info({ branch, files: files.map((f) => f.path), prune, remove: opts.remove }, '[github:mock] commit');
      return { branch, commitSha: sha, url: `https://github.mock/${this.repo.owner}/${this.repo.repo}/commit/${sha}`, filesChanged: files.length };
    }
    const base = config.github.baseBranch;
    // 1. resolve the branch head (create branch from base if missing)
    let headSha: string;
    try {
      const { data } = await this.octokit.git.getRef({ ...this.repo, ref: `heads/${branch}` });
      headSha = data.object.sha;
    } catch (e: any) {
      if (e.status !== 404) throw e;
      const { data: baseRef } = await this.octokit.git.getRef({ ...this.repo, ref: `heads/${base}` });
      await this.octokit.git.createRef({ ...this.repo, ref: `refs/heads/${branch}`, sha: baseRef.object.sha });
      headSha = baseRef.object.sha;
    }
    const { data: headCommit } = await this.octokit.git.getCommit({ ...this.repo, commit_sha: headSha });
    // placeholders are only written once – never overwrite values someone filled in
    const skipped = new Set<string>();
    for (const f of files.filter((x) => x.ifMissing)) if (await this.exists(f.path, headSha)) skipped.add(f.path);
    files = files.filter((f) => !skipped.has(f.path));
    // 2. files no longer generated below the prune prefixes (deleted by a tree entry with sha null)
    let deleted: string[] = [];
    if (prune.length) {
      const { data: existing } = await this.octokit.git.getTree({ ...this.repo, tree_sha: headCommit.tree.sha, recursive: 'true' });
      if (existing.truncated) throw new Error('Repository tree too large to list; cannot remove outdated generated files safely');
      const blobs = existing.tree.filter((e) => e.type === 'blob' && e.path).map((e) => e.path as string);
      deleted = stalePaths(blobs, files.map((f) => f.path), prune);
      if (deleted.length) logger.info({ branch, deleted }, 'removing files that are no longer generated');
    }
    // exact paths to delete: one tree listing instead of a request per path (fallback when the tree is truncated)
    const toRemove = (opts.remove ?? []).filter((p) => !deleted.includes(p) && !files.some((f) => f.path === p));
    if (toRemove.length) {
      const { data: listing } = await this.octokit.git.getTree({ ...this.repo, tree_sha: headCommit.tree.sha, recursive: 'true' });
      const present = new Set(listing.tree.filter((e) => e.type === 'blob' && e.path).map((e) => e.path as string));
      for (const p of toRemove) if (listing.truncated ? await this.exists(p, headSha) : present.has(p)) deleted.push(p);
    }
    // 3. tree with all files (content inline => blobs created by GitHub)
    const { data: tree } = await this.octokit.git.createTree({
      ...this.repo,
      base_tree: headCommit.tree.sha,
      tree: [
        ...files.map((f) => ({ path: f.path, mode: '100644' as const, type: 'blob' as const, content: f.content })),
        ...deleted.map((path) => ({ path, mode: '100644' as const, type: 'blob' as const, sha: null })),
      ],
    });
    if (tree.sha === headCommit.tree.sha) return { branch, commitSha: headSha, url: headCommit.html_url, filesChanged: 0 };
    // 4. commit + move ref
    const { data: commit } = await this.octokit.git.createCommit({ ...this.repo, message, tree: tree.sha, parents: [headSha] });
    await this.octokit.git.updateRef({ ...this.repo, ref: `heads/${branch}`, sha: commit.sha });
    return { branch, commitSha: commit.sha, url: commit.html_url, filesChanged: files.length + deleted.length };
  }

  /**
   * Brings an existing branch up to date with the base branch (merge commit, like "Update branch" in GitHub).
   * A missing branch is fine – commitFiles creates it from the base branch. A conflict stops with a clear error.
   */
  async updateFromBase(branch: string): Promise<'merged' | 'up-to-date' | 'missing'> {
    if (isMock('github')) return 'up-to-date';
    const base = config.github.baseBranch;
    try {
      await this.octokit.git.getRef({ ...this.repo, ref: `heads/${branch}` });
    } catch (e: any) {
      if (e.status === 404) return 'missing';
      throw e;
    }
    try {
      const res = await this.octokit.repos.merge({ ...this.repo, base: branch, head: base, commit_message: `Merge ${base} into ${branch}` });
      return (res.status as number) === 204 ? 'up-to-date' : 'merged';
    } catch (e: any) {
      if (e.status === 409) throw new Error(`Branch ${branch} has a merge conflict with ${base}: resolve it in GitHub, then retry`);
      throw e;
    }
  }

  async ensurePullRequest(branch: string, title: string, body: string): Promise<string> {
    if (isMock('github')) return `https://github.mock/${this.repo.owner}/${this.repo.repo}/pull/1`;
    const { data: open } = await this.octokit.pulls.list({ ...this.repo, head: `${this.repo.owner}:${branch}`, state: 'open' });
    if (open[0]) return open[0].html_url;
    const { data } = await this.octokit.pulls.create({ ...this.repo, head: branch, base: config.github.baseBranch, title, body });
    return data.html_url;
  }
}

export const githubClient = new GitHubClient();

/**
 * Sign-out state shared between logout (AuthContext), the redirect guard (RequireAuth) and the login page.
 *
 * It lives in a module variable, not in router navigation state, because signing out while on a protected page makes
 * RequireAuth redirect to /login and that redirect discards any state the Sign out / Switch account button tried to pass.
 * It is per page load (a full reload clears it), which matches the sign-out -> log-in flow it supports.
 *
 * Two things it carries:
 *  - suppressReturn: after an intentional sign-out or account switch, the next login must NOT return to the page the
 *    previous account was on (a different account may not even be allowed there — the cause of the "Not authorised"
 *    screen after signing out of admin and back in as another role). A deep-link bounce while simply logged out is not a
 *    sign-out, so it still returns the user to where they were headed.
 *  - the email to pre-fill on the login page: the account just signed out (so you log back into the same one), or blank
 *    after "Switch account" (you want a different account).
 */
type Mode = 'signout' | 'switch';

let mode: Mode | null = null;
let signedOutEmail: string | null = null;

/** Called by logout; thisTabOnly is "Switch account". */
export function noteSignOut(email: string | null, thisTabOnly: boolean) {
  mode = thisTabOnly ? 'switch' : 'signout';
  signedOutEmail = email;
}

/** Called once a login succeeds, so later deep-link bounces return to their target as normal. */
export function clearSignOut() {
  mode = null;
}

/** True between an intentional sign-out and the next successful login. */
export const isReturnSuppressed = () => mode !== null;

/** Email to pre-fill on the login page: the signed-out account, blank after a switch, or the demo default otherwise. */
export function loginEmailDefault(demo: string) {
  if (mode === 'switch') return '';
  if (mode === 'signout') return signedOutEmail ?? '';
  return demo;
}

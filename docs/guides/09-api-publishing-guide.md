# API Publishing guide (designers and publishers)

The **API Publishing** page (left menu, under API Designs) controls which API specifications developers can read on the
developer portal (**API Catalog**), and who may read them. Nothing appears in the catalog until a **publisher** approves it.

```
Designer                                   Publisher                          Developer portal (API Catalog)
pick an approved API  ─┐
  or upload a YAML    ─┼─► guideline check ─► request (waiting) ─► approve ─► visible to the chosen audience
change the spec later ─┘     (errors block)                        └► reject (with comment) → designer fixes and sends again
```

| Who | Login (demo) | Can do |
|---|---|---|
| Designer | designer@example.com | Request publishing of an approved design, upload a YAML, follow their requests |
| Publisher | publisher@example.com | See all requests, read the spec and the guideline report, approve or reject |
| Admin | admin@example.com | Everything, but cannot approve a request they made themselves |

Every demo user's password is `Portal@12345`.

---

## 1. Audience: who sees a published API

| Audience | Internal developers (all staff roles) | Public developers (CONSUMER role) |
|---|---|---|
| **Internal developers only** | ✅ | ❌ |
| **Public developers** | ✅ | ✅ |
| **Both** | ✅ | ✅ |

* Staff always see every published API. "Public" means *also* opened to external consumers.
* Consumers can only request access (consumer onboarding) to APIs they can see, so publish an API for **Public** or **Both**
  before a partner can onboard to it.
* APIs that were already in the catalog before this page existed were kept as **Internal developers only**.

---

## 2. Designer: publish an approved API

1. Open **API Publishing** → tab **APIs ready to publish**. It lists every approved design. APIs whose development is completed
   (deployed) are at the top. The columns show the development state, what is on the developer portal now, and any request
   waiting for the publisher.
2. Click **Request publishing** (or **Republish** to change the audience) → choose the audience → optional note → **Send for approval**.
3. The specification is checked against the API design guidelines again. If it passes, the request waits for a publisher, and
   the publishers are notified.

You can also do this from the design page: **Publish** → tick **Developer portal** → choose the audience. Confluence publishing
from that dialog still happens immediately; only the developer portal needs a publisher.

## 3. Designer: upload a YAML and publish

Use **Upload YAML and publish** (top right) when:
* **API-first:** the API is not built yet and developers should see the contract early. No design or development request is
  created; the spec is published as documentation only.
* **Modified spec:** an API is already published and its specification changed (for example 1.0.0 → 1.1.0). Upload the new YAML
  with the **same API name** (`info.x-api-metadata.apiName`) and the **same major version**. After approval it replaces the
  published one; until then the old one stays visible.

Steps: **Load file** (or paste) → choose the audience → note what changed → **Check and send for approval**.
If the YAML breaks an error-level guideline rule, the request is not created and the violations are listed under the editor.
Fix them and send again. Warnings do not block.

A new **major** version (2.0.0) is a separate API on the portal; it does not replace v1.

## 4. Publisher: approve or reject

1. Sign in as a publisher. You get a notification for each request; the **Publishing requests** tab shows a counter.
2. Click a request. The drawer shows the audience, who asked, their note, the **Specification** (Swagger UI),
   the **Guidelines check** report and the raw **YAML**.
3. Check: is the audience right (no internal-only API opened to the public by mistake)? Is the data classification acceptable
   for that audience? Are descriptions and examples fit for the readers?
4. **Approve and publish**, or **Reject** with a comment (a comment is required to reject). The designer is notified either way.
   On approval, developers are notified that a new API is in the catalog.

Rules the portal enforces:
* Only the PUBLISHER role (or admin) can decide.
* Nobody can approve their own request.
* Only one request per API and major version can wait at a time.
* A decided request cannot be decided again; send a new one instead.

## 5. Statuses

| Status | Meaning |
|---|---|
| WAITING FOR PUBLISHER | Request sent; not visible in the catalog yet |
| APPROVED | Live on the developer portal for its audience |
| REJECTED | Not published; see the publisher's comment |
| SUPERSEDED | Was live, replaced by a newer approved spec of the same API and major version |

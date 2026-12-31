# Guide 40 – Target response handling: what each role does

For every backend the portal now asks: *how does it answer, and how do we recognise an error?* With that, the gateway returns a
success unchanged and turns every backend error into the standard error object.

How it works inside is in [Guide 39](39-target-response-framework.md).

| Your role | Portal role | Section | You mainly… |
|---|---|---|---|
| API developer | DEVELOPER | [1](#1-api-developer-developer) | enter the rules of each backend |
| Development reviewer | REVIEWER | [2](#2-development-reviewer-reviewer) | compare the rules with the backend's documentation |
| Error catalogue authors | DEVELOPER, DESIGNER | [3](#3-error-catalogue-developer-designer) | give important backend codes a clear message |
| Operations | OPS | [4](#4-operations-ops) | deploy, find errors in the logs |
| Tester | TESTER | [5](#5-tester-tester) | test success and error answers |
| Architect, Security | ARCHITECT, SECURITY | [6](#6-architect-and-security) | know the limits |

---

## 1. API developer (DEVELOPER)

Page: **Development Requests → (request) → Open development form → Targets**.

### 1.1 Before you start

Get one success answer and one error answer from the backend's team, each with its HTTP status. Ask whether the backend ever reports
an error with status 200. SOAP and XML backends often do.

### 1.2 Default target: section *Backend response*

| Field | What to enter |
|---|---|
| Response format | JSON, XML, SOAP, or Other (files, plain text) |
| HTTP status codes that mean success | all of them, e.g. `200, 201, 202`. Every other status is an error |
| Error object (XML, SOAP) | the element that is there only when the call failed, e.g. `/response/error` |
| Status field + Values that mean success (XML, SOAP) | the element or attribute with the result, e.g. `/response/returnCode` with `0, OK` |
| Error code / description / system field | where these stand in the error answer |
| Error system | the system of the error catalogue the codes belong to. Keep `BACKEND` if the backend has none of its own |
| Status for backend failures | what the consumer gets for a backend 5xx, 401, 407 or an error with status 200; normally 502 |

How to write a field:

| | Example | Meaning |
|---|---|---|
| JSON | `errorCode` | this name, at any depth |
| JSON | `$.error.code`, `$.errors[0].code` | exactly this place |
| XML, SOAP | `errorCode` | this element, at any depth |
| XML, SOAP | `/Envelope/Body/result/code` | exactly this place; leave prefixes such as `soap:` out |
| XML, SOAP | `/result/@code` | an attribute |

Use the full path when a name occurs more than once.

### 1.3 Three examples

**JSON** – error answer `404 {"error":{"code":"E1001","description":"No such account"}}`

> Format JSON · success `200, 201` · code `$.error.code` · description `$.error.description`

**XML** – error answer `200 <response><returnCode>17</returnCode><returnText>Refused</returnText></response>`

> Format XML · success `200` · status field `/response/returnCode` with value `0` · code `/response/returnCode` · description `/response/returnText`

**SOAP** – errors as a SOAP Fault

> Format SOAP · success `200`. The Fault's code and text are read without further settings. Enter an error code field only when the
> real code stands in the Fault's detail, e.g. `/Envelope/Body/Fault/detail/error/code`.

### 1.4 Other backends and special resources

* **Additional target server:** *Same as default target* or *Own rules*. Own rules start as a copy of the default target's.
* **One resource:** in *Target endpoint per resource* choose *As target* or *Own rules*, for example for a file download on a JSON
  backend (format Other).
* Own rules replace the inherited ones completely.

### 1.5 Check and submit

**Validate** names every wrong or missing field. After provisioning, the README of the proxy (*Backend responses*) lists the rules of
every endpoint. Do not add fault rules for backend status codes to the proxy: the shared flow sees every answer first.

**Generating an existing proxy again?** Consumers that read the backend's own 4xx error bodies will get the standard error object
instead. Tell them before the release.

## 2. Development reviewer (REVIEWER)

On the request, tab **Configuration**: *Backend response* and the column *Response rules*. Confirm the checklist item *Backend response
rules … match what each backend really answers* when:

- [ ] the format and **all** success codes match the backend's documentation (a missing 202 turns a good answer into an error);
- [ ] XML and SOAP backends that report errors with status 200 have an error object or a status field;
- [ ] all success values of the status field are listed;
- [ ] error code and description point to the backend's fields, and the description holds no personal or internal data;
- [ ] a backend with its own error system in the catalogue uses it.

## 3. Error catalogue (DEVELOPER, DESIGNER)

You do not have to enter every backend code. A code that is not in the catalogue is returned with the backend's description.

Add an entry in **Error framework → Error Catalogue** when the consumer needs a better message, another status or a translation: error
system = the one of the rules, error code = the backend's code. The entry then decides status, reason and message. Approve and deploy
it as usual ([Guide 10](10-error-framework.md)).

`BACKEND.DEFAULT` is the message for codes without a description, `BACKEND.UNEXPECTED_RESPONSE` for an answer that is not in the
expected format.

## 4. Operations (OPS)

**First deployment:** follow the checklist in [Guide 39](39-target-response-framework.md#7-setup-checklist-go-live). Deploy
`sf-target-response-v1` in an environment before any newly generated proxy.

**Release of an API to production:** run `release-prod/apigee-kvm-target-responses` before the proxy's `release-prod` job. The entry is already in git;
there is nothing to fill in. Without it the proxy release stops and names the missing entry.

**Finding backend errors:** Logs Explorer, target log entries (`logType` = `apim.target`): the field `errorCode` holds the backend's code, `status`
the backend's HTTP status. The entry of the call itself has the status and code the consumer got. Both share the `correlationId`.

| Symptom | Likely cause |
|---|---|
| Good answers become errors, code `HTTP_202` or similar | the status is missing in the success codes |
| Good answers become errors, code = a value such as `OK` or `0` | the value is missing in *Values that mean success* |
| Code `UNEXPECTED_RESPONSE` | the backend answered in another format (often an HTML page of a proxy or login), or the status field is missing |
| Errors arrive as a success | the backend reports errors with status 200 and the rules have no error object or status field |
| Code `HTTP_<status>` instead of the backend's code | the error code field does not match the payload |
| A change of the rules has no effect | the KVM is cached for 2 minutes; then check that the KVM job ran |

Correct the rules with the developer in a development request, not in the KVM file.

## 5. Tester (TESTER)

For every backend (use a mock when an error cannot be produced):

| Case | Expected |
|---|---|
| each success status | same status, headers and payload as the backend |
| 404 with the backend's error body | 404, standard error object, backend's code and description |
| 500 | the status for backend failures (502), standard error object |
| 401 from the backend | 502, not 401 |
| error status with an empty or unreadable body | standard error object, code `HTTP_<status>` |
| XML / SOAP: status 200 with error object, failed status value or SOAP Fault | standard error object |
| XML / SOAP: status 200 with an HTML page | code `UNEXPECTED_RESPONSE` |
| description with a stack trace or database error | not in the answer |

Every error answer has exactly `code`, `message`, `reason`, `APIMsgRefId` and `timestamp`, and never the backend's own body.

## 6. Architect and Security

* The decision is made in one shared flow. Changes to it need a new review of all formats; a change of behaviour is a new version.
* Backend error bodies no longer reach consumers. Descriptions do, if a description field is configured. Leave it empty for backends
  whose descriptions contain personal or internal data; the catalogue's message is returned instead.
* Payloads are never logged by this flow. Codes with unusual characters are logged as `NOT_LOGGABLE`.

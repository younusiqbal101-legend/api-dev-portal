# Business Requirement Document – Partner Order Fulfilment

Document type: BRD · Version 1.2 · Owner: Partner Channel (business) · Status: Approved for design

## 1. Purpose
Partners (resellers and distributors) need to place orders for our products, follow the order status,
update orders before they are processed, and see where their goods are while in transit, without
calling the customer service desk. Today orders arrive by e-mail and spreadsheets and are re-keyed
into SAP; status and delivery questions generate around 1,200 calls per month.

## 2. Business objectives
| # | Objective | KPI |
|---|---|---|
| BO-1 | Digital order intake for all partners | 90 % of partner orders received via API within 6 months |
| BO-2 | Self-service order status | 50 % fewer "where is my order" calls |
| BO-3 | Real-time delivery visibility | Location of goods visible with a delay of at most 15 minutes |
| BO-4 | Fewer order corrections by phone | 80 % of changes made by partners themselves |

## 3. Scope
In scope:
- **Order creation**: partners create purchase orders with one or more order lines.
- **Order status**: partners see the current status of each order and the history of status changes (milestones).
- **Order updates**: partners can change an order (delivery date, delivery address, references, quantities of lines) while it has not been confirmed; partners can cancel an order before it is shipped; the order desk confirms orders.
- **Order location**: partners track the shipment of an order, see its current location and the list of location updates along the route.

Out of scope: invoicing, payments, returns, price quotations.

## 4. Stakeholders
| Stakeholder | Interest |
|---|---|
| Partner Channel team | Business owner, partner experience |
| Order Desk (order management team) | Order confirmation, SAP data quality |
| Logistics team | Carrier integration, shipment visibility |
| Information Security | Partner access, protection of delivery data |

## 5. Business rules
| ID | Rule |
|---|---|
| BR-01 | An order contains one or more order lines; each line references a product code and a quantity greater than 0. |
| BR-02 | Order status lifecycle: NEW → CONFIRMED → IN_FULFILMENT → SHIPPED → DELIVERED; CANCELLED is possible from NEW and CONFIRMED only. |
| BR-03 | Partners may update an order only while its status is NEW. |
| BR-04 | Every status change is recorded as a milestone with timestamp, new status and an optional comment. |
| BR-05 | A shipment is created by the carrier once the order is SHIPPED; one order can have several shipments (split deliveries). |
| BR-06 | Location updates are received from the carrier at least every 15 minutes while the shipment is IN_TRANSIT. |
| BR-07 | A partner may only see its own orders and shipments. |
| BR-08 | Duplicate order submissions (same partner reference) must not create two orders. |

## 6. Data protection
The delivery address and the contact person (name, e-mail, phone) are personal data. Classification:
**CONFIDENTIAL**. Location data of a shipment reveals delivery addresses and must also be protected.

## 7. Non-functional requirements
| ID | Requirement |
|---|---|
| NFR-01 | Partners integrate server-to-server; mutual TLS and OAuth 2.0 are mandatory for partners. |
| NFR-02 | Expected volume: 2,000 orders per day, 30,000 status / location queries per day, peaks of 20 requests per second. |
| NFR-03 | Response time P95 below 800 ms for queries, below 2 s for order creation. |
| NFR-04 | Availability 99.5 % during business hours (07:00–22:00 IST). |

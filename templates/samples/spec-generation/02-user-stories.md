# User Stories – Partner Order Fulfilment

Epic E1 – Order creation
US-101: As a partner, I want to create an order with one or more order lines so that I can buy products for my customers.
US-102: As a partner, I want to add an order line to an order so that I can order additional products before confirmation.
Acceptance (US-101): order number returned; duplicate partner reference rejected (BR-08); quantity > 0 (BR-01).

Epic E2 – Order status
US-201: As a partner, I want to view an order so that I can see its current status, lines and delivery details.
US-202: As a partner, I want to view all my orders by status so that I can follow up on open orders.
US-203: As a partner, I want to view all order milestones of an order so that I can see when the status changed.
Acceptance (US-203): milestones are returned in chronological order with status and timestamp (BR-04).

Epic E3 – Order updates
US-301: As a partner, I want to update an order before it is confirmed so that I can correct the delivery date or address.
US-302: As a partner, I want to update an order line so that I can correct the ordered quantity.
US-303: As a partner, I want to cancel an order so that I do not receive goods I no longer need.
US-304: As an order desk agent, I want to confirm an order so that fulfilment can start.
Acceptance (US-301, US-303): rejected with a business error when the status does not allow the change (BR-02, BR-03).

Epic E4 – Order location
US-401: As a partner, I want to track a shipment so that I know its current location and expected delivery date.
US-402: As a partner, I want to search shipments by order number so that I can find all deliveries of an order.
US-403: As a partner, I want to view all location updates of a shipment so that I can see the route of my goods.
Acceptance (US-401): current location is not older than 15 minutes while in transit (BR-06).

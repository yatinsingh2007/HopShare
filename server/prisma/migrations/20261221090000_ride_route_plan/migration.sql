-- Shortest stop order, legs and road line for a booked ride
ALTER TABLE "Ride" ADD COLUMN "routePlan" JSONB;
-- How the fare was shared: "distance" or "even"
ALTER TABLE "Ride" ADD COLUMN "fareSplit" TEXT;

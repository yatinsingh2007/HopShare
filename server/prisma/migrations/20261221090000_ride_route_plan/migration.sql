-- Shortest stop order, legs and road line for a booked ride
ALTER TABLE "Ride" ADD COLUMN "routePlan" JSONB;

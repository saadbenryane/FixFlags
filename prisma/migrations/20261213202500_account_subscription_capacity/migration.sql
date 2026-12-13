-- Existing subscriptions retain their original site allowance.
ALTER TABLE "users" ADD COLUMN "accountPricedSubscription" BOOLEAN NOT NULL DEFAULT false;

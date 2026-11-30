CREATE TYPE "SiteJourneyFocus" AS ENUM ('CONTACT', 'SIGNUP', 'PRICING');

ALTER TABLE "projects" ADD COLUMN "journeyFocus" "SiteJourneyFocus";

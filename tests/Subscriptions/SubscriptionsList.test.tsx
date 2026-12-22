/**
 * The shop's list of a customer's subscriptions, against what the server really answers.
 */

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, screen } from "@testing-library/react";
import { installFakeApi } from "../support/fakeApi";
import { customer, renderStore, signedInAs } from "../support/renderStore";
import { serveSubscription, subscriptionOf, type SubscriptionState } from "../support/subscriptionFixtures";

installFakeApi();
afterEach(cleanup);

const open = async (state: SubscriptionState) => {
  signedInAs(customer());
  serveSubscription(state);
  const app = renderStore("/portal/subscriptions");
  await screen.findByText(/^Active \(\d\)$/);
  return app;
};

describe("my subscriptions", () => {
  it("an active subscription: its schedule, next delivery and products, and a way to manage it", async () => {
    const app = await open("active");
    expect(screen.getByText("Active (1)")).toBeTruthy();
    expect(screen.getByText(subscriptionOf("active").subscriptionNumber)).toBeTruthy();
    expect(screen.getByText("Weekly · Every Sunday")).toBeTruthy();
    expect(screen.getByText("10 Jan 2027")).toBeTruthy();
    await app.user.click(screen.getByRole("link", { name: /Manage/ }));
    await app.waitForPath(`/portal/subscriptions/${subscriptionOf("active")._id}`);
  });

  it("paused and cancelled subscriptions are counted under their own tabs", async () => {
    await open("paused");
    expect(screen.getByText("Paused (1)")).toBeTruthy();
    cleanup();
    await open("cancelled");
    expect(screen.getByText("Cancelled (1)")).toBeTruthy();
  });

  it("a new subscription can be started", async () => {
    const app = await open("active");
    await app.user.click(screen.getByRole("link", { name: /New Subscription/ }));
    await app.waitForPath("/portal/subscriptions/new");
  });
});

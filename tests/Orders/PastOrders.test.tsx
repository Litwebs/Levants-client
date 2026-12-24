/** A customer's past orders in the shop, against answers recorded from the real server. */

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, screen, waitFor } from "@testing-library/react";
import { api, installFakeApi, NETWORK_DOWN } from "../support/fakeApi";
import { customer, renderStore, signedInAs } from "../support/renderStore";
import { messageOf, orderOf, reply, serveOrder, type OrderState } from "../support/orderFixtures";

installFakeApi();
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const list = async (state: OrderState) => {
  signedInAs(customer());
  serveOrder(state);
  const app = renderStore("/portal/orders");
  await screen.findByText(orderOf(state).orderId);
  return app;
};
const open = async (state: OrderState, change?: (order: any) => void) => {
  signedInAs(customer());
  const id = serveOrder(state);
  if (change) { const answer = reply(`${state}.order`) as any; change(answer.body.data.order); api.on("GET", "/portal/orders/:orderId", answer); }
  const app = renderStore(`/portal/orders/${id}`);
  await screen.findByRole("heading", { name: orderOf(state).orderId });
  return app;
};
const refunds = () => screen.getByRole("heading", { name: "Refunds" }).parentElement!.textContent;

describe("the list", () => {
  it("shows each order, searches on the server, and opens one", async () => {
    const app = await list("paid");
    expect(screen.getByText("£6.00")).toBeTruthy();
    await app.user.type(screen.getByPlaceholderText("Search orders..."), "milk");
    await waitFor(() => expect(api.calls("GET", "/portal/orders").at(-1)!.query).toMatchObject({ search: "milk", page: "1" }));
    await app.user.click(screen.getByRole("link", { name: /View details/ }));
    expect(await screen.findByText("Order Details")).toBeTruthy();
  });

  it("£4 back to the card and £2 as store credit are shown separately", async () => {
    await list("mixedRefunded");
    expect(screen.getByText("Card refunds to date £4.00 · Store credit returned £2.00")).toBeTruthy();
  });

  it("paid with store credit and refunded: never called a card refund", async () => {
    await list("creditRefunded");
    expect(screen.getByText("Store credit returned £6.00")).toBeTruthy();
    expect(screen.queryByText(/Card refunds/)).toBeNull();
  });

  it("can't be loaded: says so", async () => {
    signedInAs(customer());
    api.on("GET", "/portal/orders", NETWORK_DOWN);
    renderStore("/portal/orders");
    expect(await screen.findByText("Failed to load your orders. Please try again.")).toBeTruthy();
  });
});

describe("one order", () => {
  it("the address can be changed before the cut-off", async () => {
    const app = await open("paid");
    await app.user.click(screen.getByRole("button", { name: "Change delivery" }));
    const work = [...screen.getByLabelText<HTMLSelectElement>("Saved delivery address").options].find((o) => /2 Office Street/.test(o.text))!;
    await app.user.selectOptions(screen.getByLabelText("Saved delivery address"), work);
    api.on("PATCH", "/portal/orders/:orderId/delivery", reply("delivery.changed"));
    await app.user.click(screen.getByRole("button", { name: "Save delivery changes" }));
    expect(await screen.findByText("Delivery details updated.")).toBeTruthy();
    expect(screen.getByText(/^2 Office Street, /)).toBeTruthy();
    expect(api.calls("PATCH", "/portal/orders/:orderId/delivery")[0].body).toEqual({ deliveryAddressId: work.value });
  });

  it("the cut-off passes while they choose: told so, and the order stays on screen", async () => {
    const app = await open("paid");
    await app.user.click(screen.getByRole("button", { name: "Change delivery" }));
    const work = [...screen.getByLabelText<HTMLSelectElement>("Saved delivery address").options].find((o) => /2 Office Street/.test(o.text))!;
    await app.user.selectOptions(screen.getByLabelText("Saved delivery address"), work);
    api.on("PATCH", "/portal/orders/:orderId/delivery", reply("delivery.tooLate"));
    await app.user.click(screen.getByRole("button", { name: "Save delivery changes" }));
    expect(await screen.findByText(messageOf("delivery.tooLate"))).toBeTruthy();
    expect(screen.getByRole("heading", { name: orderOf("paid").orderId })).toBeTruthy();
  });

  it("the receipt opens, also for an order paid with store credit", async () => {
    const opened = vi.spyOn(window, "open").mockReturnValue(null);
    const app = await open("credit");
    api.on("GET", "/portal/orders/:orderId/receipt-url", reply("receipt"));
    await app.user.click(screen.getByRole("button", { name: "Download Receipt" }));
    await waitFor(() => expect(opened).toHaveBeenCalledWith(expect.stringMatching(/\/api\/portal\/orders\/[a-f0-9]{24}\/receipt\/custom$/), "_blank", "noopener,noreferrer"));
  });

  it("refunds: £4 to the card and £2 of store credit; credit only is never shown as an old card refund", async () => {
    await open("mixedRefunded");
    expect(refunds()).toMatch(/£2\.00Returned as store credit.*£4\.00Succeeded/);
    cleanup();
    await open("creditRefunded");
    expect(refunds()).toMatch(/£6\.00Returned as store credit/);
    expect(refunds()).not.toMatch(/Legacy/);
  });

  it("the delivery photo comes from the customer's own address for it", async () => {
    await open("paid", (order) => { order.metadata = { deliveryProofUrl: `/api/portal/orders/${order._id}/delivery-proof` }; });
    expect(screen.getByAltText("Delivery proof").getAttribute("src")).toMatch(/\/api\/portal\/orders\/[a-f0-9]{24}\/delivery-proof$/);
    expect(screen.getByAltText("Delivery proof").getAttribute("src")).not.toContain("/files/");
  });

  it("not found", async () => {
    signedInAs(customer());
    serveOrder("paid");
    api.on("GET", "/portal/orders/:orderId", { status: 404, body: { success: false, message: "Order not found" } });
    renderStore("/portal/orders/aaaaaaaaaaaaaaaaaaaaaaaa");
    expect(await screen.findByText("Order not found")).toBeTruthy();
  });
});

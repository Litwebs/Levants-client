/**
 * Storefront sign-in (/login): the form, every server answer, the email-code step for unverified accounts,
 * where the customer is sent afterwards, and the portal guards.
 */

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, screen, waitFor } from "@testing-library/react";
import { installFakeApi, fail, NETWORK_DOWN, ok, deferred } from "../support/fakeApi";
import { customer, renderStore, signedInAs, signedOut, signsIn } from "../support/renderStore";

const api = installFakeApi();
afterEach(cleanup);

const fill = async (app: ReturnType<typeof renderStore>, email = "casey@example.com", password = "Milk-Round-77") => {
  await screen.findByRole("heading", { name: /Welcome back|Complete your subscription/ });
  if (email) await app.user.type(screen.getByLabelText("Email address"), email);
  if (password) await app.user.type(screen.getByLabelText("Password"), password);
  await app.user.click(screen.getByRole("button", { name: /sign in/i }));
};
const alertText = async () => (await screen.findByRole("alert")).textContent;

describe("sign-in form", () => {
  it("asks for both email and password before sending anything", async () => {
    signedOut();
    const app = renderStore("/login");
    await fill(app, "", "");
    expect(await alertText()).toBe("Please enter your email and password.");
    expect(api.calls("POST", "/portal/auth/login")).toHaveLength(0);
  });

  it("fills in the email from the link", async () => {
    signedOut();
    renderStore("/login?email=%20Casey%40Example.com");
    expect(((await screen.findByLabelText("Email address")) as HTMLInputElement).value).toBe("casey@example.com");
  });

  it("signs in with a tidied email and goes to the home page", async () => {
    signedOut();
    api.on("POST", "/portal/auth/login", signsIn(customer()));
    const app = renderStore("/login");
    await fill(app, "  Casey@Example.com ");
    await app.waitForPath("/");
    expect(api.calls("POST", "/portal/auth/login")[0].body).toEqual({ email: "casey@example.com", password: "Milk-Round-77" });
    expect(localStorage.getItem("portal-authenticated")).toBe("true");
  });

  it("keeps the button disabled while signing in", async () => {
    signedOut();
    const slow = deferred(ok({ customer: customer() }));
    api.on("POST", "/portal/auth/login", slow.handler);
    const app = renderStore("/login");
    await fill(app);
    await waitFor(() => expect((screen.getByRole("button", { name: /sign/i }) as HTMLButtonElement).disabled).toBe(true));
    slow.release();
  });
});

describe("where the customer goes after signing in", () => {
  it("goes straight to a prepared subscription when the link asks for it", async () => {
    signedOut();
    api.on("POST", "/portal/auth/login", signsIn(customer()));
    const app = renderStore(`/login?redirect=${encodeURIComponent("/portal/subscriptions/new?prepared=1")}`);
    expect(await screen.findByRole("heading", { name: "Complete your subscription" })).toBeTruthy();
    await fill(app);
    await app.waitForPath("/portal/subscriptions/new?prepared=1");
  });

  it.each([["//evil.example/steal"], ["/\\evil.example"], ["https://evil.example"], ["javascript:alert(1)"]])(
    "never leaves the site for a return address of %s", async (redirect) => {
      signedOut();
      api.on("POST", "/portal/auth/login", signsIn(customer()));
      const app = renderStore(`/login?redirect=${encodeURIComponent(redirect)}`);
      await fill(app);
      await app.waitForPath("/");
    },
  );
});

describe("when sign-in fails", () => {
  it.each([
    ["a wrong email or password", fail("CUSTOMER_LOGIN_INVALID"), "Invalid email or password"],
    ["a disabled account", fail("CUSTOMER_LOGIN_DISABLED"), "Your account has been disabled. Please contact support."],
    ["too many attempts", fail("RATE_LIMITED_LOGIN"), "Too many login attempts, please try again later."],
  ])("shows the server's message for %s, without trying to renew a session", async (_label, reply, text) => {
    signedOut();
    api.on("POST", "/portal/auth/login", reply);
    const app = renderStore("/login");
    await fill(app);
    expect(await alertText()).toBe(text);
    expect(app.path()).toBe("/login");
    expect(api.calls("POST", "/portal/auth/refresh")).toHaveLength(1); // only the start-up check's own renewal
  });

  it("says sign-in is unavailable when the server cannot be reached", async () => {
    signedOut();
    api.on("POST", "/portal/auth/login", NETWORK_DOWN);
    const app = renderStore("/login");
    await fill(app);
    expect(await alertText()).toBe("Unable to sign in right now. Please try again.");
  });
});

describe("unverified email", () => {
  const unverified = () => fail("CUSTOMER_EMAIL_NOT_VERIFIED", { data: { requiresEmailVerification: true } });

  it("asks for the emailed code, verifies it, then signs in", async () => {
    signedOut();
    api.once("POST", "/portal/auth/login", unverified());
    const app = renderStore("/login");
    await fill(app);
    expect(await screen.findByRole("heading", { name: "Verify your email" })).toBeTruthy();
    expect((screen.getByLabelText("Email address") as HTMLInputElement).disabled).toBe(true);

    api.on("POST", "/portal/auth/email-verification/confirm", ok({ customer: customer() }, "Email verified successfully"));
    api.on("POST", "/portal/auth/login", signsIn(customer()));
    await app.user.type(screen.getByLabelText("Verification code"), "12a34-56");
    expect((screen.getByLabelText("Verification code") as HTMLInputElement).value).toBe("123456");
    await app.user.click(screen.getByRole("button", { name: /verify/i }));
    await app.waitForPath("/");
    expect(api.calls("POST", "/portal/auth/email-verification/confirm")[0].body).toEqual({ email: "casey@example.com", code: "123456" });
    expect(api.calls("POST", "/portal/auth/login")).toHaveLength(2);
  });

  it("asks for all six digits before sending", async () => {
    signedOut();
    api.on("POST", "/portal/auth/login", unverified());
    const app = renderStore("/login");
    await fill(app);
    await screen.findByLabelText("Verification code");
    await app.user.type(screen.getByLabelText("Verification code"), "123");
    await app.user.click(screen.getByRole("button", { name: /verify/i }));
    expect(await alertText()).toBe("Please enter the 6-digit verification code.");
    expect(api.calls("POST", "/portal/auth/email-verification/confirm")).toHaveLength(0);
  });

  it.each([
    ["a wrong code", fail("CUSTOMER_CODE_INVALID"), "Invalid verification code"],
    ["too many wrong codes", fail("CUSTOMER_CODE_TOO_MANY"), "Too many attempts. Please request a new code."],
    ["an expired code", fail("CUSTOMER_CODE_EXPIRED"), "Verification code expired. Please request a new code."],
  ])("shows the server's message for %s", async (_label, reply, text) => {
    signedOut();
    api.on("POST", "/portal/auth/login", unverified());
    api.on("POST", "/portal/auth/email-verification/confirm", reply);
    const app = renderStore("/login");
    await fill(app);
    await app.user.type(await screen.findByLabelText("Verification code"), "123456");
    await app.user.click(screen.getByRole("button", { name: /verify/i }));
    await waitFor(async () => expect((await screen.findByRole("alert")).textContent).toBe(text));
  });

  it("sends a new code to the email", async () => {
    signedOut();
    api.on("POST", "/portal/auth/login", unverified());
    api.on("POST", "/portal/auth/email-verification/resend", ok(null, "If an account exists, a verification code has been sent."));
    const app = renderStore("/login");
    await fill(app);
    await app.user.click(await screen.findByRole("button", { name: /resend/i }));
    await waitFor(() => expect(api.calls("POST", "/portal/auth/email-verification/resend")).toHaveLength(1));
    expect(api.calls("POST", "/portal/auth/email-verification/resend")[0].body).toEqual({ email: "casey@example.com" });
  });
});

describe("guards", () => {
  it("sends a signed-in customer away from sign-in to their dashboard", async () => {
    signedInAs(customer());
    const app = renderStore("/login");
    await app.waitForPath("/portal/dashboard");
  });

  it("sends a signed-out visitor from a portal page to sign in, and back to that page afterwards", async () => {
    signedOut();
    api.on("POST", "/portal/auth/login", signsIn(customer()));
    api.on("GET", "/portal/addresses", ok({ addresses: [] }));
    const app = renderStore("/portal/addresses?view=all");
    await app.waitForPath("/login?redirect=%2Fportal%2Faddresses%3Fview%3Dall");
    await fill(app);
    await app.waitForPath("/portal/addresses?view=all");
  });

  it("sends /portal to the dashboard or to sign in", async () => {
    signedInAs(customer());
    const signedIn = renderStore("/portal");
    await signedIn.waitForPath("/portal/dashboard");
    cleanup();
    signedOut();
    const visitor = renderStore("/portal");
    await visitor.waitForPath("/login");
  });

  it("forgets a stale signed-in flag when the server says the session is gone", async () => {
    signedOut();
    localStorage.setItem("portal-authenticated", "true");
    const app = renderStore("/portal/account");
    await app.waitForPath("/login?redirect=%2Fportal%2Faccount");
    expect(localStorage.getItem("portal-authenticated")).toBeNull();
  });
});

describe("autofill", () => {
  it("the code box lets phones offer the emailed code", async () => {
    signedOut();
    api.on("POST", "/portal/auth/login", fail("CUSTOMER_EMAIL_NOT_VERIFIED", { data: { requiresEmailVerification: true } }));
    const app = renderStore("/login");
    await fill(app);
    expect((await screen.findByLabelText("Verification code")).getAttribute("autocomplete")).toBe("one-time-code");
  });
});

describe("sending a new code from sign-in", () => {
  it("confirms when a new code has been sent", async () => {
    signedOut();
    api.on("POST", "/portal/auth/login", fail("CUSTOMER_EMAIL_NOT_VERIFIED", { data: { requiresEmailVerification: true } }));
    api.on("POST", "/portal/auth/email-verification/resend", ok(null, "If an account exists, a verification code has been sent."));
    const app = renderStore("/login");
    await fill(app);
    await app.user.click(await screen.findByRole("button", { name: /resend/i }));
    expect((await screen.findByRole("status")).textContent).toBe("A new code has been sent to your email.");
  });

  it("if signing in fails after the code is accepted, goes back to sign in and says the email is verified", async () => {
    signedOut();
    api.on("POST", "/portal/auth/login", fail("CUSTOMER_EMAIL_NOT_VERIFIED", { data: { requiresEmailVerification: true } }));
    api.on("POST", "/portal/auth/email-verification/confirm", ok({ customer: customer() }, "Email verified successfully"));
    const app = renderStore("/login");
    await fill(app);
    const codeBox = await screen.findByLabelText("Verification code");
    api.on("POST", "/portal/auth/login", NETWORK_DOWN);
    await app.user.type(codeBox, "654321");
    await app.user.click(screen.getByRole("button", { name: /verify/i }));
    expect((await screen.findByRole("status")).textContent).toBe("Your email is verified. Please sign in.");
    expect(screen.queryByLabelText("Verification code")).toBeNull();
    expect((screen.getByLabelText("Email address") as HTMLInputElement).value).toBe("casey@example.com");
    expect(await alertText()).toBe("Unable to sign in right now. Please try again.");
  });

  it("shows why a new code could not be sent", async () => {
    signedOut();
    api.on("POST", "/portal/auth/login", fail("CUSTOMER_EMAIL_NOT_VERIFIED", { data: { requiresEmailVerification: true } }));
    api.on("POST", "/portal/auth/email-verification/resend", NETWORK_DOWN);
    const app = renderStore("/login");
    await fill(app);
    await app.user.click(await screen.findByRole("button", { name: /resend/i }));
    await waitFor(async () => expect(await alertText()).toBe("Unable to resend code right now. Please try again."));
  });
});

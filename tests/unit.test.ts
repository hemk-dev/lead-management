import { describe, expect, it } from "vitest";
import { htmlToText, leadVars, renderTemplate, toHtml } from "@/lib/template";
import { currentHour, endOfToday, startOfToday } from "@/lib/time";
import { createSessionToken, verifySessionToken } from "@/lib/auth";
import { describeError } from "@/lib/engine";

describe("template rendering", () => {
  const lead = {
    email: "jane@acme.com",
    firstName: "Jane",
    lastName: "Doe",
    company: "Acme",
    customFields: { website: "acme.com", City: "Pune" },
  };

  it("fills standard and custom variables", () => {
    const out = renderTemplate("Hi {{firstName}} {{lastName}} from {{company}} ({{website}}, {{city}})", leadVars(lead));
    expect(out).toBe("Hi Jane Doe from Acme (acme.com, Pune)");
  });

  it("uses fallbacks when a value is empty or missing", () => {
    const vars = leadVars({ email: "x@y.com" });
    expect(renderTemplate("Hi {{firstName|there}}, {{company | your team}}", vars)).toBe("Hi there, your team");
    expect(renderTemplate("Hi {{firstName}}!", vars)).toBe("Hi !");
  });

  it("escapes lead data inside HTML bodies", () => {
    const vars = leadVars({ email: "x@y.com", firstName: "<script>alert(1)</script>" });
    expect(renderTemplate("<p>Hi {{firstName}}</p>", vars, true)).toBe(
      "<p>Hi &lt;script&gt;alert(1)&lt;/script&gt;</p>",
    );
  });

  it("converts plain text to paragraphs and HTML back to text", () => {
    expect(toHtml("Hello\nthere\n\nBye")).toBe("<p>Hello<br>there</p>\n<p>Bye</p>");
    expect(toHtml("<p>already html</p>")).toBe("<p>already html</p>");
    expect(htmlToText('<p>Hi</p><p>See <a href="https://x.com">site</a></p>')).toBe("Hi\n\nSee site (https://x.com)");
  });
});

describe("time zone helpers (TIMEZONE=Asia/Kolkata)", () => {
  // 20:00 UTC on 6 Dec = 01:30 IST on 7 Dec
  const instant = new Date("2026-12-06T20:00:00Z");

  it("computes the local day in India, not UTC", () => {
    expect(startOfToday(instant).toISOString()).toBe("2026-12-06T18:30:00.000Z"); // 7 Dec 00:00 IST
    expect(endOfToday(instant).toISOString()).toBe("2026-12-07T18:30:00.000Z"); // 8 Dec 00:00 IST
    expect(currentHour(instant)).toBe(1);
  });

  it("matches the 11 PM IST cron time", () => {
    expect(currentHour(new Date("2026-12-06T17:30:00Z"))).toBe(23);
  });
});

describe("login session tokens", () => {
  it("accepts a valid token and rejects tampered ones", async () => {
    process.env.ADMIN_USERNAME = "admin";
    process.env.ADMIN_PASSWORD = "secret";
    process.env.AUTH_SECRET = "unit-test-secret";
    try {
      const token = await createSessionToken();
      expect(await verifySessionToken(token)).toBe(true);
      expect(await verifySessionToken(token.replace(/.$/, (c) => (c === "a" ? "b" : "a")))).toBe(false);
      expect(await verifySessionToken(`1.${token.split(".")[1]}`)).toBe(false); // expired
      expect(await verifySessionToken(undefined)).toBe(false);
    } finally {
      delete process.env.ADMIN_USERNAME;
      delete process.env.ADMIN_PASSWORD;
      delete process.env.AUTH_SECRET;
    }
  });
});

describe("error descriptions", () => {
  it("gives readable text for connection errors with an empty message", () => {
    const agg = Object.assign(new AggregateError([new Error("connect ECONNREFUSED 127.0.0.1:25")], ""), {
      code: "ESOCKET",
    });
    expect(describeError(agg)).toBe("ESOCKET: connect ECONNREFUSED 127.0.0.1:25");
  });
});

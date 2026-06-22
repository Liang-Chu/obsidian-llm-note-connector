import { describe, it, expect } from "vitest";
import { BackendClient, type AuthProvider } from "../src/api/backendClient";
import { ApiError } from "../src/api/transport";
import { FakeTransport, ok, err } from "./fakes";

function auth(token = "tok"): AuthProvider {
  return { baseUrl: () => "http://localhost:8000/", token: () => token };
}

describe("BackendClient", () => {
  it("sends the Bearer header on authed calls", async () => {
    const t = new FakeTransport(() => ok({ entities: [], pages: 1 }));
    await new BackendClient(t, auth("secret")).allEntities();
    expect(t.calls[0].headers?.["Authorization"]).toBe("Bearer secret");
  });

  it("does NOT send auth on login, and posts the right body (totp empty by default)", async () => {
    const t = new FakeTransport(() => ok({ device_id: "d", token: "newtok", name: "Obsidian" }));
    const res = await new BackendClient(t, auth("ignored")).login("u", "p", "Obsidian – Mac");
    expect(t.calls[0].headers?.["Authorization"]).toBeUndefined();
    expect(t.calls[0].url).toBe("http://localhost:8000/api/auth/login");
    expect(JSON.parse(t.calls[0].body!)).toEqual({ username: "u", password: "p", totp_code: "", device_name: "Obsidian – Mac", platform: "obsidian" });
    expect(res.token).toBe("newtok");
  });

  it("includes the 2FA code in the login body when given", async () => {
    const t = new FakeTransport(() => ok({ device_id: "d", token: "tok", name: "x" }));
    await new BackendClient(t, auth()).login("u", "p", "Dev", "123456");
    expect(JSON.parse(t.calls[0].body!).totp_code).toBe("123456");
  });

  it("reads auth config (unauthenticated), and tolerates older backends", async () => {
    const t = new FakeTransport(() => ok({ credentials_set: true, totp_enabled: true, auth_enabled: true }));
    const cfg = await new BackendClient(t, auth()).getAuthConfig();
    expect(cfg?.totp_enabled).toBe(true);
    expect(t.calls[0].headers?.["Authorization"]).toBeUndefined(); // no auth
    const t2 = new FakeTransport(() => err(404));
    expect(await new BackendClient(t2, auth()).getAuthConfig()).toBeNull();
  });

  it("pages through all entities", async () => {
    const t = new FakeTransport((req) => {
      const page = Number(new URL(req.url).searchParams.get("page"));
      return ok({ entities: [{ entity_id: `e${page}`, canonical_name: `E${page}`, entity_type: "person" }], pages: 3, page });
    });
    const all = await new BackendClient(t, auth()).allEntities();
    expect(all.map((e) => e.entity_id)).toEqual(["e1", "e2", "e3"]);
  });

  it("maps non-2xx to ApiError with the server detail", async () => {
    const t = new FakeTransport(() => err(401, "invalid username or password"));
    await expect(new BackendClient(t, auth()).allEdges()).rejects.toMatchObject({
      name: "ApiError",
      status: 401,
      message: "invalid username or password",
    });
  });

  it("getSchema swallows errors (returns null)", async () => {
    const t = new FakeTransport(() => err(500, "boom"));
    expect(await new BackendClient(t, auth()).getSchema()).toBeNull();
  });

  it("logout tolerates a 401 (already revoked)", async () => {
    const t = new FakeTransport(() => err(401));
    await expect(new BackendClient(t, auth()).logout()).resolves.toBeUndefined();
  });

  it("wraps transport failures as a reachability ApiError", async () => {
    const t = new FakeTransport(() => { throw new Error("ECONNREFUSED"); });
    await expect(new BackendClient(t, auth()).allEdges()).rejects.toBeInstanceOf(ApiError);
  });
});

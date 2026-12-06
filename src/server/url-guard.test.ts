import { describe, expect, it } from "vitest";

import { isPrivateIp, resolvePublicUrl, validatePublicUrlSyntax } from "./url-guard";

describe("isPrivateIp", () => {
  it("bloqueia faixas IPv4 privadas, loopback, metadata, CGNAT, documentação e multicast", () => {
    for (const ip of [
      "127.0.0.1",
      "10.0.0.1",
      "172.16.0.1",
      "172.31.255.254",
      "192.168.1.10",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "192.0.2.1",
      "198.18.0.1",
      "224.0.0.1",
      "240.0.0.1",
    ]) {
      expect(isPrivateIp(ip), ip).toBe(true);
    }
  });

  it("bloqueia IPv6 privados incluindo formas expandidas, mapeadas em hex, IPv4-compatible, NAT64 e 6to4", () => {
    for (const ip of [
      "::1",
      "[::1]",
      "0:0:0:0:0:0:0:1",
      "::",
      "fc00::1",
      "fd12:3456::1",
      "fe80::1",
      "fec0::1",
      "ff02::1",
      "64:ff9b::127.0.0.1",
      "64:ff9b:1::1",
      "100::1",
      "::ffff:127.0.0.1",
      "::ffff:7f00:1",
      "0:0:0:0:0:ffff:7f00:1",
      "0:0:0:0:0:ffff:a9fe:a9fe",
      "::7f00:1",
      "::127.0.0.1",
      "2002:7f00:1::1",
      "2001:db8::1",
    ]) {
      expect(isPrivateIp(ip), ip).toBe(true);
    }
  });

  it("aceita endereços públicos IPv4, IPv6 e IPv4-mapped públicos", () => {
    expect(isPrivateIp("8.8.8.8")).toBe(false);
    expect(isPrivateIp("1.1.1.1")).toBe(false);
    expect(isPrivateIp("2001:4860:4860::8888")).toBe(false);
    expect(isPrivateIp("::ffff:8.8.8.8")).toBe(false);
    expect(isPrivateIp("::ffff:0808:0808")).toBe(false);
  });
});

describe("validatePublicUrlSyntax", () => {
  it("rejeita portas não padrão (exceto 80/443), credenciais, esquemas inválidos e hosts internos", () => {
    expect(validatePublicUrlSyntax("javascript:alert(1)")).toEqual({ ok: false, error: "invalid_url" });
    expect(validatePublicUrlSyntax("file:///etc/passwd")).toEqual({ ok: false, error: "invalid_url" });
    expect(validatePublicUrlSyntax("https://user:pass@example.com/lot/1")).toEqual({
      ok: false,
      error: "blocked_host",
    });
    expect(validatePublicUrlSyntax("http://8.8.8.8:6379/")).toEqual({ ok: false, error: "blocked_host" });
    expect(validatePublicUrlSyntax("https://example.com:5432/")).toEqual({ ok: false, error: "blocked_host" });
    expect(validatePublicUrlSyntax("http://localhost/lotes")).toEqual({ ok: false, error: "blocked_host" });
    expect(validatePublicUrlSyntax("http://localhost./lotes")).toEqual({ ok: false, error: "blocked_host" });
    expect(validatePublicUrlSyntax("https://db.internal/lot")).toEqual({ ok: false, error: "blocked_host" });
    expect(validatePublicUrlSyntax("https://db.internal./lot")).toEqual({ ok: false, error: "blocked_host" });
    expect(validatePublicUrlSyntax("https://example.com:443/lot/1").ok).toBe(true);
    expect(validatePublicUrlSyntax("http://example.com:80/lot/1").ok).toBe(true);
  });
});

describe("resolvePublicUrl", () => {
  it("bloqueia hostname que resolve para IP privado ou misto (público + privado)", async () => {
    const blocked = await resolvePublicUrl("https://evil.example/lot", async () => [
      { address: "93.184.216.34", family: 4 },
      { address: "169.254.169.254", family: 4 },
    ]);
    expect(blocked).toEqual({ ok: false, error: "blocked_host" });
  });

  it("retorna o IP público validado e hostname sem trailing dot para fixação no socket", async () => {
    const resolved = await resolvePublicUrl("https://leilao.example./lote/1", async () => [
      { address: "2001:4860:4860::8888", family: 6 },
      { address: "93.184.216.34", family: 4 },
    ]);
    expect(resolved.ok).toBe(true);
    if (resolved.ok) {
      expect(resolved.value.hostname).toBe("leilao.example");
      expect(resolved.value.address).toBe("93.184.216.34");
      expect(resolved.value.family).toBe(4);
    }
  });
});

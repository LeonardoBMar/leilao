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

  it("dispensa lookup DNS para IP literal publico e trata DNS vazio, erro e timeout como network_error", async () => {
    let calls = 0;
    const literal = await resolvePublicUrl("https://93.184.216.34/lote/1", async () => {
      calls += 1;
      return [];
    });
    expect(literal.ok).toBe(true);
    expect(calls).toBe(0);

    expect(await resolvePublicUrl("https://leilao.example/a", async () => [])).toEqual({
      ok: false,
      error: "network_error",
    });
    expect(
      await resolvePublicUrl("https://leilao.example/b", async () => {
        throw new Error("ENOTFOUND");
      }),
    ).toEqual({ ok: false, error: "network_error" });
    expect(await resolvePublicUrl("https://leilao.example/c", () => new Promise(() => {}), 5)).toEqual({
      ok: false,
      error: "network_error",
    });
  });
});

describe("limites de CIDR IPv4 e IPv6 em isPrivateIp", () => {
  it("respeita fronteiras exatas das faixas CIDR IPv4 reservadas e publicas adjacentes", () => {
    const expectedPrivate = [
      "0.0.0.0",
      "0.255.255.255",
      "10.0.0.0",
      "10.255.255.255",
      "100.64.0.0",
      "100.127.255.255",
      "127.0.0.0",
      "127.255.255.255",
      "169.254.0.0",
      "169.254.255.255",
      "172.16.0.0",
      "172.31.255.255",
      "192.0.0.0",
      "192.0.0.255",
      "192.0.2.0",
      "192.0.2.255",
      "192.168.0.0",
      "192.168.255.255",
      "198.18.0.0",
      "198.19.255.255",
      "198.51.100.0",
      "198.51.100.255",
      "203.0.113.0",
      "203.0.113.255",
      "224.0.0.0",
      "255.255.255.255",
    ];
    for (const ip of expectedPrivate) {
      expect(isPrivateIp(ip), `private: ${ip}`).toBe(true);
    }

    const expectedPublic = [
      "1.0.0.0",
      "9.255.255.255",
      "11.0.0.0",
      "100.63.255.255",
      "100.128.0.0",
      "126.255.255.255",
      "128.0.0.0",
      "169.253.255.255",
      "169.255.0.0",
      "172.15.255.255",
      "172.32.0.0",
      "192.0.1.0",
      "192.0.3.0",
      "192.167.255.255",
      "192.169.0.0",
      "198.17.255.255",
      "198.20.0.0",
      "198.51.99.255",
      "198.51.101.0",
      "203.0.112.255",
      "203.0.114.0",
      "223.255.255.255",
    ];
    for (const ip of expectedPublic) {
      expect(isPrivateIp(ip), `public: ${ip}`).toBe(false);
    }
  });

  it("respeita fronteiras IPv6 (ULA, link-local, site-local, Teredo, 6to4, NAT64, IPv4-mapped/translated) e falha fechado", () => {
    const expectedPrivateV6 = [
      "0:0:0:0:0:0:ffff:ffff",
      "::ffff:10.0.0.1",
      "::ffff:172.16.0.1",
      "::ffff:192.168.1.1",
      "::ffff:169.254.169.254",
      "::ffff:100.64.0.1",
      "0:0:0:0:ffff:0:7f00:1",
      "64:ff9b::8.8.8.8",
      "64:ff9b:1:ffff::1",
      "100::ffff",
      "2001::1",
      "2001:2:0:ffff::1",
      "2001:db8:ffff::1",
      "2002:0a00:0001::1",
      "2002:c0a8:0101::1",
      "fc00::",
      "fdff:ffff::1",
      "fe80::",
      "fe80::1%eth0",
      "febf:ffff::1",
      "fec0::",
      "feff:ffff::1",
      "ff00::",
      "ffff::1",
      "",
      "not-an-ip",
      "999.0.0.1",
    ];
    for (const ip of expectedPrivateV6) {
      expect(isPrivateIp(ip), `private-v6: ${ip}`).toBe(true);
    }

    const expectedPublicV6 = [
      "0:0:0:0:0:1::1",
      "::ffff:172.15.255.255",
      "::ffff:172.32.0.1",
      "::ffff:100.128.0.1",
      "0:0:0:0:ffff:0:0808:0808",
      "64:ff9b:2::1",
      "100:0:0:1::1",
      "2001:1::1",
      "2001:2:1::1",
      "2001:db9::1",
      "2002:0808:0808::1",
      "fbff:ffff::1",
      "fe00::1",
      "fe7f:ffff::1",
    ];
    for (const ip of expectedPublicV6) {
      expect(isPrivateIp(ip), `public-v6: ${ip}`).toBe(false);
    }
  });
});

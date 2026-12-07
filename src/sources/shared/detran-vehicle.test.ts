import { describe, expect, it } from "vitest";

import { splitDetranVehicle } from "./detran-vehicle";

describe("splitDetranVehicle", () => {
  it("separa marca e modelo padrão separados por barra", () => {
    expect(splitDetranVehicle("VW/GOL 1.6")).toEqual({ brand: "VW", model: "GOL 1.6" });
    expect(splitDetranVehicle("  fiat/uno mille  ")).toEqual({ brand: "FIAT", model: "UNO MILLE" });
  });

  it("remove prefixos de importado e montadora antes da barra", () => {
    expect(splitDetranVehicle("I/FIAT SIENA ELX")).toEqual({ brand: "FIAT", model: "SIENA ELX" });
    expect(splitDetranVehicle("IMP/VW GOLF")).toEqual({ brand: "VW", model: "GOLF" });
    expect(splitDetranVehicle("JTA/SUZUKI EN125")).toEqual({ brand: "SUZUKI", model: "EN125" });
    expect(splitDetranVehicle("Y/YAMAHA FAZER 250")).toEqual({ brand: "YAMAHA", model: "FAZER 250" });
    expect(splitDetranVehicle("JTA-SUZUKI/GSR150I")).toEqual({ brand: "SUZUKI", model: "GSR150I" });
  });

  it("expande abreviações conhecidas de marca", () => {
    expect(splitDetranVehicle("CHEV/ONIX LT")).toEqual({ brand: "CHEVROLET", model: "ONIX LT" });
    expect(splitDetranVehicle("MMC/L200 TRITON")).toEqual({ brand: "MITSUBISHI", model: "L200 TRITON" });
    expect(splitDetranVehicle("M.BENZ/AXOR 2544")).toEqual({ brand: "MERCEDES-BENZ", model: "AXOR 2544" });
    expect(splitDetranVehicle("MBENZ/ATEGO 1419")).toEqual({ brand: "MERCEDES-BENZ", model: "ATEGO 1419" });
    expect(splitDetranVehicle("M BENZ/OF 1721")).toEqual({ brand: "MERCEDES-BENZ", model: "OF 1721" });
  });

  it("registra o comportamento atual de M. BENZ e LR antes da unificação", () => {
    expect(splitDetranVehicle("M. BENZ/LK 1513")).toEqual({ brand: "M. BENZ", model: "LK 1513" });
    expect(splitDetranVehicle("LR/EVOQUE")).toEqual({ brand: "LR", model: "EVOQUE" });
  });

  it("trata entradas nulas, vazias ou sem barra", () => {
    expect(splitDetranVehicle(null)).toEqual({ brand: null, model: null });
    expect(splitDetranVehicle("   ")).toEqual({ brand: null, model: null });
    expect(splitDetranVehicle("REBOQUE ARTESANAL")).toEqual({ brand: null, model: "REBOQUE ARTESANAL" });
  });
});

import { describe, expect, it } from "vitest";

import { categoryOfVehicle, isKnownVehicleBrand } from "./vehicle-category";

describe("categoryOfVehicle", () => {
  it("classifica marcas pesadas e marcas exclusivas de motos", () => {
    expect(categoryOfVehicle("SCANIA", "R450")).toBe("Pesados");
    expect(categoryOfVehicle("IVECO", "DAILY")).toBe("Pesados");
    expect(categoryOfVehicle("YAMAHA", "FAZER 250")).toBe("Motos");
    expect(categoryOfVehicle("HAOJUE", "DK150")).toBe("Motos");
  });

  it("distingue carros de motos em marcas mistas (Honda, Suzuki, BMW)", () => {
    expect(categoryOfVehicle("HONDA", "CIVIC EXL")).toBe("Carros");
    expect(categoryOfVehicle("HONDA", "HR-V TOURING")).toBe("Carros");
    expect(categoryOfVehicle("HONDA", "CG 160 TITAN")).toBe("Motos");

    expect(categoryOfVehicle("SUZUKI", "GRAND VITARA")).toBe("Carros");
    expect(categoryOfVehicle("SUZUKI", "GSR150I")).toBe("Motos");

    expect(categoryOfVehicle("BMW", "G 310 GS")).toBe("Motos");
    expect(categoryOfVehicle("BMW", "320I")).toBe("Carros");
  });

  it("classifica utilitários, pesados de marcas de passeio e carros comuns", () => {
    expect(categoryOfVehicle("VW", "SAVEIRO ROBUST")).toBe("Utilitarios");
    expect(categoryOfVehicle("FIAT", "STRADA FREEDOM")).toBe("Utilitarios");
    expect(categoryOfVehicle("FORD", "CARGO 1719")).toBe("Pesados");
    expect(categoryOfVehicle("MERCEDES-BENZ", "ATEGO 2426")).toBe("Pesados");
    expect(categoryOfVehicle("VW", "GOL 1.6")).toBe("Carros");
  });

  it("retorna null para marca nula ou desconhecida", () => {
    expect(categoryOfVehicle(null, "GOL")).toBeNull();
    expect(categoryOfVehicle("RANDON", "SR BA")).toBeNull();
  });
});

describe("isKnownVehicleBrand", () => {
  it("reconhece marcas de carro, moto e mistas e rejeita desconhecidas", () => {
    expect(isKnownVehicleBrand("VW")).toBe(true);
    expect(isKnownVehicleBrand("YAMAHA")).toBe(true);
    expect(isKnownVehicleBrand("HONDA")).toBe(true);
    expect(isKnownVehicleBrand("SCANIA")).toBe(true);
    expect(isKnownVehicleBrand("DESCONHECIDA")).toBe(false);
  });
});

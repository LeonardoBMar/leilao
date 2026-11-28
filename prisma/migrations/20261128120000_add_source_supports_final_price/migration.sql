-- Adiciona flag supports_final_price em sources (D-99):
-- fontes sem preço final pós-pregão permanecem no catálogo (/leiloes) e alertas,
-- mas são filtradas das estimativas e do /mercado.
ALTER TABLE "sources" ADD COLUMN "supports_final_price" BOOLEAN NOT NULL DEFAULT true;

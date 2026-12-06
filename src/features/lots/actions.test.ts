import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireUserMock, hasOwnedLotMock, extractPdfTextMock, saveLotNoticeAuditMock } = vi.hoisted(() => ({
  requireUserMock: vi.fn(),
  hasOwnedLotMock: vi.fn(),
  extractPdfTextMock: vi.fn(),
  saveLotNoticeAuditMock: vi.fn(),
}));

vi.mock("next/cache", () => ({ refresh: vi.fn(), revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/server/auth", () => ({ requireUser: requireUserMock }));
vi.mock("@/server/collector/refresh-listing", () => ({ refreshTrackedListingForOwner: vi.fn() }));
vi.mock("@/features/analyses/mutations", () => ({ applyNoticeFeesToDraft: vi.fn(), createDraft: vi.fn() }));
vi.mock("@/lib/pdf-text", () => ({ MAX_PDF_BYTES: 4 * 1024 * 1024, extractPdfText: extractPdfTextMock }));
vi.mock("./queries", () => ({ getLot: vi.fn(), hasOwnedLot: hasOwnedLotMock }));
vi.mock("./mutations", () => ({
  createLot: vi.fn(),
  deleteLot: vi.fn(),
  saveLotNoticeAudit: saveLotNoticeAuditMock,
  setLotArchived: vi.fn(),
  setLotFollowed: vi.fn(),
  toggleLotDiligenceItem: vi.fn(),
  updateCurrentBid: vi.fn(),
  updateLot: vi.fn(),
  updateLotsState: vi.fn(),
}));

import { auditLotNoticeAction } from "./actions";

const VALID_LOT_ID = "01950000-0000-7000-8000-000000000010";

function pdfFormData(): FormData {
  const form = new FormData();
  form.set("noticeFile", new File(["%PDF-1.4 fake"], "edital.pdf", { type: "application/pdf" }));
  return form;
}

describe("auditLotNoticeAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("interrompe antes de extrair PDF quando o usuário não está autenticado", async () => {
    requireUserMock.mockRejectedValue(new Error("REDIRECT:/login"));

    await expect(auditLotNoticeAction(VALID_LOT_ID, { status: "idle" }, pdfFormData())).rejects.toThrow(
      "REDIRECT:/login",
    );
    expect(hasOwnedLotMock).not.toHaveBeenCalled();
    expect(extractPdfTextMock).not.toHaveBeenCalled();
    expect(saveLotNoticeAuditMock).not.toHaveBeenCalled();
  });

  it("interrompe antes de extrair PDF quando o lote não pertence ao usuário", async () => {
    requireUserMock.mockResolvedValue({ id: "01950000-0000-7000-8000-000000000001", email: null });
    hasOwnedLotMock.mockResolvedValue(false);

    const outcome = await auditLotNoticeAction(VALID_LOT_ID, { status: "idle" }, pdfFormData());
    expect(outcome.status).toBe("error");
    expect(extractPdfTextMock).not.toHaveBeenCalled();
    expect(saveLotNoticeAuditMock).not.toHaveBeenCalled();
  });
});

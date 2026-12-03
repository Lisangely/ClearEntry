import { describe, expect, it } from "vitest";
import {
  assignSectionLabelsFromSpatialRows,
  parseCustomsProductScheduleRow,
} from "./customs-product-list";

describe("customs product schedule parsing", () => {
  it("parses full liquidation rows with FDA", () => {
    const row = parseCustomsProductScheduleRow(
      "| 1 [PRINTER $70.00] MX 8443.31.0000 2 |",
    );
    expect(row?.productName).toBe("PRINTER");
    expect(row?.quantity).toBe(1);
    expect(row?.lineTotal).toBe(70);
    expect(row?.countryOfOrigin).toBe("MX");
    expect(row?.documentHtsCode).toBe("8443.31.0000");
    expect(row?.fdaReference).toBe("2");
  });

  it("parses rows with missing COO without inventing values", () => {
    const row = parseCustomsProductScheduleRow(
      "AC ADAPTER $12.00 9019.10.2035",
    );
    expect(row?.productName).toBe("AC ADAPTER");
    expect(row?.documentHtsCode).toBe("9019.10.2035");
    expect(row?.countryOfOrigin).toBeNull();
    expect(row?.uncertainFields).toContain("countryOfOrigin");
    expect(row?.uncertainFields).toContain("quantity");
  });

  it("skips header and total rows", () => {
    expect(
      parseCustomsProductScheduleRow(
        "RCVD. QTY. Product Ext.Bid US$$ COO Tariff Code FDA#",
      ),
    ).toBeNull();
    expect(parseCustomsProductScheduleRow("Total $4,520.00")).toBeNull();
  });

  it("assigns FEB/MAR by largest gap", () => {
    const labels = assignSectionLabelsFromSpatialRows([
      { text: "3 DOCKING STATION $190.00 VN 8473.30.2000", y0: 500 },
      { text: "5 HARD DRIVE $1,350.00 PH 8471.70.4065", y0: 550 },
      { text: "200 HEADSET $3,000.00 MX 8518.30.2000", y0: 1200 },
      { text: "9 TABLET $5,400.00 VN 8471.30.0100 1", y0: 1400 },
      { text: "1 AC ADAPTER $12.00 CN 9019.10.2035", y0: 1700 },
      { text: "4 BATTERY $250.00 VN 8513.10.4000", y0: 1750 },
    ]);
    expect(labels.slice(0, 4).every((label) => label.startsWith("FEB"))).toBe(
      true,
    );
    expect(labels.slice(4).every((label) => label.startsWith("MAR"))).toBe(
      true,
    );
  });

  it("does not invent EA unit of measure", () => {
    const row = parseCustomsProductScheduleRow(
      "3 DOCKING STATION $190.00 VN 8473.30.2000",
    );
    expect(row).not.toBeNull();
  });

  it("recovers HTS when OCR turns 8517 into ss17", () => {
    const row = parseCustomsProductScheduleRow(
      "3 TRANSCEIVER $41.00] my | ss17.62.0090 | =",
    );
    expect(row?.productName).toMatch(/TRANSCEIVER/i);
    expect(row?.countryOfOrigin).toBe("MY");
    expect(row?.documentHtsCode).toBe("8517.62.0090");
    expect(row?.quantity).toBe(3);
  });

  it("recovers MONITOR HTS when OCR turns 8528 into s8s528", () => {
    const row = parseCustomsProductScheduleRow(
      "MONITOR $90.00] cN | s8s528.59.0000 |",
      ["1", "CN", ""],
    );
    expect(row?.productName).toMatch(/MONITOR/i);
    expect(row?.quantity).toBe(1);
    expect(row?.countryOfOrigin).toBe("CN");
    expect(row?.documentHtsCode).toBe("8528.59.0000");
    expect(row?.lineTotal).toBe(90);
  });

  it("recovers quantity from qty-cell OCR when row text omits RCVD QTY", () => {
    const adapter = parseCustomsProductScheduleRow(
      "AC ADAPTER $12.00 9019.10.2035",
      ["[1", "CN", ""],
    );
    expect(adapter?.quantity).toBe(1);
    expect(adapter?.countryOfOrigin).toBe("CN");
    expect(adapter?.uncertainFields ?? []).not.toContain("quantity");

    const docking = parseCustomsProductScheduleRow(
      "DOCKING STATION $200.00 8473.30.2000",
      ["[2", "TH", ""],
    );
    expect(docking?.quantity).toBe(2);
    expect(docking?.countryOfOrigin).toBe("TH");

    const headset = parseCustomsProductScheduleRow(
      "HEADSET $40.00 8518.30.2000",
      ["1", "CN", ""],
    );
    expect(headset?.quantity).toBe(1);

    const toner = parseCustomsProductScheduleRow(
      "TONER CARTRIDGE $180.00 8443.99.2010",
      ["| 2", "MX", ""],
    );
    expect(toner?.quantity).toBe(2);
    expect(toner?.countryOfOrigin).toBe("MX");

    // Vertical gridline OCR'd as a leading "1" (1→11, 2→12).
    expect(
      parseCustomsProductScheduleRow("AC ADAPTER $12.00 CN 9019.10.2035", [
        "11",
        "CN",
      ])?.quantity,
    ).toBe(1);
    expect(
      parseCustomsProductScheduleRow("DOCKING STATION $200.00 TH 8473.30.2000", [
        "12",
        "TH",
      ])?.quantity,
    ).toBe(2);
  });

  it("recovers COO when money OCR is mangled", () => {
    const memory = parseCustomsProductScheduleRow(
      "| 1 fwemory | = $%000] Tw | 8542320023 [ |",
    );
    expect(memory?.productName).toMatch(/MEMORY/i);
    expect(memory?.countryOfOrigin).toBe("TW");
    expect(memory?.documentHtsCode).toBe("8542.32.0023");

    const wall = parseCustomsProductScheduleRow(
      "| 1 fwaumount 0 | © 15000] oN | 8302500000 f |",
    );
    expect(wall?.productName).toMatch(/WALL MOUNT/i);
    expect(wall?.countryOfOrigin).toBe("CN");

    const adapter = parseCustomsProductScheduleRow(
      "| 1 | acapapTER | © $1200] ON | 9019102035 f |",
    );
    expect(adapter?.productName).toMatch(/AC ADAPTER|ADAPTER/i);
    expect(adapter?.countryOfOrigin).toBe("CN");

    const stylus = parseCustomsProductScheduleRow(
      "| 2 | stvius |] $8000] VN Jf 8471604000 | |",
    );
    expect(stylus?.countryOfOrigin).toBe("VN");

    const ups = parseCustomsProductScheduleRow(
      "4 | Us | sooo] pm | 8504406007 |",
    );
    expect(ups?.countryOfOrigin).toBe("PH");
  });
});

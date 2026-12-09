import { describe, expect, it } from "vitest";
import { extractPackingListFromPdfText } from "./pdf-packing-list";
import { recognizeProductTable } from "./table-recognize";

const CLEAN_LIQUIDATION_TEXT = `
FEB, 26
RCVD. QTY. Product Ext. Bid US$$ COO Tariff Code FDA#
3 DOCKING STATION $190.00 VN 8473.30.2000
5 HARD DRIVE $1,350.00 PH 8471.70.4065
4 INVERTER $900.00 CN 8504.40.9570
1 KEYBOARD $120.00 CN 8471.60.2000
1 LAPTOP $320.00 CN 8471.30.0100
1 MEMORY $90.00 TW 8542.32.0023
8 MONITOR $700.00 CN 8528.59.0000
1 PRINTER $70.00 MX 8443.31.0000 2
1 TABLET $100.00 MX 8471.30.0100 1
2 UPS $530.00 PH 8504.40.6007
1 WALL MOUNT $150.00 CN 8302.50.0000
Total $4,520.00

200 HEADSET $3,000.00 MX 8518.30.2000
9 TABLET $5,400.00 VN 8471.30.0100 1

MAR, 26
1 AC ADAPTER $12.00 CN 9019.10.2035
4 BATTERY $250.00 VN 8513.10.4000
1 DESKTOP $280.00 MX 8471.41.0150
2 DOCKING STATION $200.00 TH 8473.30.2000
1 HEADSET $40.00 CN 8518.30.2000
3 KEYBOARD $330.00 CN 8471.60.2000
1 MEMORY $85.00 CN 8542.32.0023
1 MONITOR $90.00 CN 8528.59.0000
1 PRINTER $145.00 CN 8443.31.0000 2
2 STYLUS $80.00 VN 8471.60.4000
2 TONER CARTRIDGE $180.00 MX 8443.99.2010
3 TRANSCEIVER $41.00 MY 8517.62.0090
4 UPS $970.00 PH 8504.40.6007
3 WALL MOUNT $325.00 CN 8302.50.0000
`.trim();

const OCR_SPARSE_SAMPLE = `
| 3 [pockiNGsTATION | = $190.00] VN | 8473.30.2000 f |
| 5 [HARDDRIVE 0 | 1.35000] PH | 8471704065 [ |
| 4 Inverter 0 |  $90000] CN | 8504409570 f |
| 2 | DOCKINGSTATION | ~~ $20000] TH | 8473302000 f |
| 3 | TRANsCEWER | $41.00] MY | 8517.620090 | |
| 3 [|  waemount | $325.00] CN | 8302500000 | |
`.trim();

/** Live browser OCR excerpt from Liquidation_Feb25_Mar26 (garbled PSM). */
const OCR_LIVE_GARBLED_SAMPLE = `
[FEB, 26 |

5 Ipockmostation | sow] wn | eermmomn | |
= wooRve | #is000] pn | eeviroanss | |
+ Jwvemter | seooo] on | evadosso | |
 Jkevaomrs | smow] on | eereoson | |
 Joeror | wow] on ees | |
 wewory | sooo] tw | eeeczoom | |
 wonmor | ooo] on | ssassooo0 | |
7 Joes | wow] pn | esvaaveoor | |
[7 wacwounr | svoo0] on | sozsooo | |
[| rcaowrer | seo] on [wwwmn]
= | eamenv | moo] wn | esuroam | |
 T bescor | swoo] wx | eeratono| |
| pockmostaton | som] Tn | eerssozon | |
[1 weoser | siooo] on | eeazn0] |
5 | weveown | ow] on | eerieomn | |
TT weworv | woo on | wwmonm | |
wonton | sem] on | eeeesooo0 | |
= svis | soo] ww | eereoaon | |
| vovemcartRbeE | sion] wx | sesseezon | |
[5 | vranscewer | sao] wv | esrezaos0 | |
`.trim();

describe("liquidation packing export recognition", () => {
  it("parses clean liquidation rows without LINE| markers", () => {
    const table = recognizeProductTable({
      text: CLEAN_LIQUIDATION_TEXT,
      mode: "packing_list",
      extractionMethod: "pdf_text",
    });
    expect(table.errors).toEqual([]);
    expect(table.lines.length).toBe(27);
    expect(
      table.lines.some((line) =>
        /^(total|subtotal)$/i.test((line.description ?? "").trim()),
      ),
    ).toBe(false);
    const docking = table.lines.find((line) =>
      /docking station/i.test(line.description ?? ""),
    );
    expect(docking?.quantity).toBe(3);
    expect(docking?.countryOfOrigin).toBe("VN");
    expect(docking?.documentHtsCode).toBe("8473.30.2000");
    const acAdapter = table.lines.find((line) =>
      /ac adapter/i.test(line.description ?? ""),
    );
    expect(acAdapter?.documentHtsCode).toBe("9019.10.2035");
    expect(acAdapter?.countryOfOrigin).toBe("CN");
    expect(
      table.lines.some((line) => /starter motor/i.test(line.description ?? "")),
    ).toBe(false);
  });

  it("recovers OCR-mangled liquidation rows with product corrections", () => {
    const table = recognizeProductTable({
      text: OCR_SPARSE_SAMPLE,
      mode: "packing_list",
      extractionMethod: "local_ocr",
    });
    expect(table.errors).toEqual([]);
    expect(table.lines.length).toBeGreaterThanOrEqual(5);
    const products = table.lines.map((line) => line.description);
    expect(products).toEqual(
      expect.arrayContaining([
        "DOCKING STATION",
        "HARD DRIVE",
        "INVERTER",
        "TRANSCEIVER",
        "WALL MOUNT",
      ]),
    );
    const hardDrive = table.lines.find((line) => line.description === "HARD DRIVE");
    expect(hardDrive?.quantity).toBe(5);
    expect(hardDrive?.countryOfOrigin).toBe("PH");
    expect(hardDrive?.documentHtsCode).toBe("8471.70.4065");
  });

  it("extractPackingListFromPdfText returns reviewable lines for liquidation OCR", () => {
    const parsed = extractPackingListFromPdfText(OCR_SPARSE_SAMPLE, {
      extractionMethod: "local_ocr",
    });
    expect(parsed.errors.some((error) => error.code === "table_not_detected")).toBe(
      false,
    );
    expect(parsed.packingList.lines.length).toBeGreaterThanOrEqual(5);
    expect(parsed.unsupported).toBe(false);
  });

  it("recovers multiple packing lines from live garbled Liquidation browser OCR", () => {
    const table = recognizeProductTable({
      text: OCR_LIVE_GARBLED_SAMPLE,
      mode: "packing_list",
      extractionMethod: "local_ocr",
    });
    expect(table.lines.length).toBeGreaterThanOrEqual(10);
    const products = new Set(table.lines.map((line) => line.description));
    expect(products.has("DOCKING STATION")).toBe(true);
    expect(products.has("HARD DRIVE")).toBe(true);
    expect(products.has("MEMORY")).toBe(true);
    expect(products.has("MONITOR")).toBe(true);
    expect(products.has("TRANSCEIVER")).toBe(true);
    expect(products.has("DESKTOP")).toBe(true);
    expect(
      table.lines.some((line) => (line.sectionLabel ?? "").startsWith("FEB")),
    ).toBe(true);
  });
});

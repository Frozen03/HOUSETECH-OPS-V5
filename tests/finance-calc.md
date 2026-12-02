# Finance calculation paths (FIN-001)

This file records the behaviour that `web/finance-calc.js` preserves. It does not change any rule. Amounts below were worked out from the formulas (integer and IEEE arithmetic), not by treating a test result as the specification.

The builder, the HTML preview, `PUT /finance/docs`, and `createDocument` do not share one rounding rule. Each path below is a separate function.

## Call sites

| Path | Where it runs | Function |
|---|---|---|
| Browser line | `web/finance.js` `recalcItem` | `browserLine` |
| Browser totals | `web/finance.js` `calcTotals(items=state.items)` | `browserTotals` |
| Preview line | `web/docflow/document-preview.js` `calc` | `previewLine` |
| Issued save | `server/server.js` `PUT /finance/docs`, only when the saved status is not `Osnutek` and the previous status was `Osnutek` or the document is new | `issuedDocumentTotals` |
| Create | `server/v5-routes.js` `createDocument` | `createDocumentTotals` and `createDocumentLineDiscount` (always `0`) |

`calcTotals()` with no arguments still reads `state.items`. `vatBreakdown` still calls `recalcItem`. Draft `PUT` does not call `issuedDocumentTotals`. An already issued document keeps the stored items and totals. `server/finance-pdf.js` is unchanged.

`web/finance-calc.js` is the same UMD shape as `web/payroll-core.js`: Node `require`s it, and a classic script tag sets `globalThis.HTFinanceCalc`. `web/Finance.html` loads `./finance-calc.js` before `./finance.js`. `web/docflow/document-preview.html` loads `../finance-calc.js` before `./document-preview.js`. The page scripts call that global. No build step and no new dependency.

## Parsing

Browser (`recalcItem`) trims, removes spaces, and if a comma is present treats dots as thousands separators: `"1.234,5"` → `1234.5`, `"1 234,5"` → `1234.5`.

Preview only replaces the first comma with a dot: `"1.234,5"` → `0` (not a number), `"1 234,5"` → `0`, `"10,5"` → `10.5`.

The server uses `Number(...)` on quantity, price, and discount. VAT in the server formulas is `Math.round(net * i.vat) / 100` with the rate as stored (`22`, not `0.22`). A rate string such as `"22,5"` does not become `22.5` on the server; `Math.round` of that product is `NaN`.

## Browser and preview line

```
base = qty * price
discounted = base - base * discount / 100
net = advanceDeduction ? discounted : max(0, discounted)
vat = net * rate / 100
gross = net + vat
```

No rounding. `recalcItem` returns `{net, vat, gross}`. Preview `calc` also returns `base`. Totals are the raw sums. The screen then formats with `Intl` (sl-SI, 2 fraction digits). `0.3843` is shown as `0,38 €` in the builder and `0,38` in the preview.

## Issued `PUT`

Each line net is still rounded to 2 decimals. VAT is then calculated once per rate on the summed net base (Pravilnik o izvajanju ZDDV-1, člen 139), not once per line. `totals` stays `{net, vat, gross}` and also carries `vatBreakdown` and `reverseChargeVat`.

```
lineNet = Math.round(qty * price * (1 - discount/100) * 100) / 100
base(rate) = sum of lineNet at that rate
vat(rate) = Math.round(base(rate) * rate) / 100
```

Payable VAT is the sum of those rate amounts. A 76.a reverse-charge line (`tax.mode === 'reverse'` or `reverseCharge`) contributes 0 to payable VAT and to gross. Its informative VAT is `Math.round(base * underlyingRate) / 100` and is stored as `reverseChargeVat` plus `vatBreakdown[].informativeVat`. Unit prices may have more than 2 decimals; the line net is what gets rounded.

The line is rejected with `Neveljavna postavka dokumenta.` when net is not finite, quantity is not greater than 0, price is negative without `advanceDeduction`, or discount is outside 0–100. `Math.round` halves towards +∞, and `Math.round(1.005 * 100) / 100` is `1` because `1.005 * 100` is `100.49999999999999`.

## `createDocument`

The stored line discount is forced to `0`. The line net does not read discount. VAT uses the same once-per-rate rule as an issued document:

```
net = Math.round(qty * price * 100) / 100
vat(rate) = Math.round(sum(net at rate) * rate) / 100
```

The document is still saved as `Osnutek`.

## Worked examples

Normal line, 2 × 50 €, no discount, 22 %:

- browser and preview: 100 / 22 / 122
- issued and createDocument: 100 / 22 / 122

Decimal line, 2.5 × 12.40 €, 9.5 %:

- browser: 31 / 2.945 / 33.945

Discount 10 % on 4 × 25 €, 22 %:

- browser: 90 / 19.8 / 109.8

Discount 33.33 % on 3 × 10 €, 22 %:

- browser net is the IEEE value `20.000999999999998` (30 − 30 × 33.33 / 100), VAT `4.400219999999999`, gross `24.401219999999995`
- issued, which rounds the discounted base first: 20 / 4.4 / 24.4
- createDocument ignores the 33.33 and prices the full 30: 30 / 6.6 / 36.6

Mixed rates, 1 × 100 € at 22 %, 2 × 40 € at 9.5 %, 1 × 10 € at 0 %:

- browser sums: 190 / 29.6 / 219.6
- issued sums: 190 / 29.6 / 219.6

Zeros: quantity 0, price 0, VAT 0, or 100 % discount all produce a 0 / 0 / 0 browser line. An empty list totals 0 / 0 / 0 on every path.

`advanceDeduction` keeps a negative net. Without it, `Math.max(0, net)` makes the browser net 0. Issued `PUT` allows a negative price only when `advanceDeduction` is set.

- 1 × −40 €, 22 %, advance: browser −40 / −8.8 / −48.8
- same line without the flag: browser 0 / 0 / 0, and issued `PUT` throws
- 1 × −0.105 €, 22 %, advance: browser −0.105 / −0.0231 / −0.1281; issued `PUT` stores −0.10 / −0.02 / −0.12 because `Math.round(-10.5)` is −10

Three lines of 1 × 0.105 € at 22 %:

- browser raw 0.315 / 0.0693 / 0.3843, shown as 0,32 / 0,07 / 0,38 €
- per line the issued net is 0.11 and per-line VAT would be 0.02, summing to 0.33 / 0.06 / 0.39
- issued `PUT` and createDocument store 0.33 / 0.07 / 0.40 because VAT is `Math.round(0.33 * 22) / 100` once for the rate

One line of 3 × 0.105 € at 22 %:

- browser raw is the same 0.315 / 0.0693 / 0.3843, still shown as 0,38 € gross
- issued `PUT` and createDocument store 0.32 / 0.07 / 0.39

1 × 1.005 € at 22 %:

- browser 1.005 / 0.2211 / 1.2261
- server paths 1 / 0.22 / 1.22

1 × 0.005 €: issued net is `Math.round(0.5) / 100` = 0.01. 1 × 10.005 €: `10.005 * 100` is `1000.5000000000001`, so the issued net is 10.01, not 10.

## What was not changed

Line nets and the 1.005 binary value stay as they are. VAT on an issued document and on `createDocument` is rounded once per rate. Draft `PUT` still stores the totals the client sent. Issuing recalculates. `createDocument` still forces discount 0. The builder totals bar reads `documentTotals`, which uses the same per-rate rule and skips a line that would be rejected. The preview recalculates from the lines and ignores stored totals. The PDF line column still prints `qty * price * (1 - discount/100)` with no cent rounding, while the PDF footer prints stored totals. The server still accepts client-sent totals and discounts on drafts.

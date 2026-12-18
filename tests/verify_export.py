"""Verify an exported workbook: structure with openpyxl, formulas recalculated by LibreOffice.

Usage: python3 tests/verify_export.py <exported.xlsx> <expected.json> <workdir>
Analisi!C4 follows TODAY(), so the 'Mese' column is checked against the current month.
"""
import datetime as dt, json, subprocess, sys, zipfile, os
from openpyxl import load_workbook

src, exp_path, work = sys.argv[1:4]
exp = json.load(open(exp_path))
state = exp["state"]
fails = []
def check(cond, msg):
    print(("OK   " if cond else "FAIL ") + msg)
    if not cond: fails.append(msg)

check(zipfile.ZipFile(src).testzip() is None, "zip CRCs valid")
wb = load_workbook(src)
T, K = wb["Transazioni"], wb["Categorie"]
check([c.value for c in T[1]][:4] == ["Data", "Categoria", "Note", "Valore"], "Transazioni header intact")
check(T.max_row == len(state["transactions"]) + 1, f"Transazioni rows = {T.max_row - 1}")
check(isinstance(T["A2"].value, dt.datetime) and T["A2"].number_format == "dd/mm/yyyy hh:mm", f"A2 is a date: {T['A2'].value!r}")
check(isinstance(T["D2"].value, (int, float)), f"D2 is numeric: {T['D2'].value!r}")
by_id_ts = {(t["ts"], t["cat"], t["cents"]) for t in state["transactions"]}
rows = {(r[0].strftime("%Y-%m-%dT%H:%M"), r[1], round(r[3] * 100)) for r in T.iter_rows(min_row=2, values_only=True)}
check(rows == by_id_ts, "every transaction round-trips (date, category, cents)")
check(any(r[2] == 'àèì € & <x> "q"' for r in T.iter_rows(min_row=2, values_only=True)), "special chars in notes preserved, control char stripped")
cats = [(K.cell(r, 1).value, K.cell(r, 2).value) for r in range(2, 22) if K.cell(r, 1).value]
check(cats == [(c["name"], c["type"]) for c in state["categories"]], f"Categorie written ({len(cats)})")
check(K["C2"].value and K["A23"].value, "Categorie help notes kept")
check(wb["Analisi"]["C10"].value.startswith("=SUMIF"), "formulas untouched")

# Recalculate with LibreOffice and compare with the app's own monthly totals.
os.makedirs(work, exist_ok=True)
subprocess.run(["soffice", "--headless", "--calc", "--convert-to", "xlsx:Calc MS Excel 2007 XML", "--outdir", work, src],
               check=True, capture_output=True, timeout=180)
calc = load_workbook(os.path.join(work, os.path.basename(src)), data_only=True)
A, M = calc["Analisi"], calc["Mensile"]
cur = dt.date.today().strftime("%Y-%m")
if cur in exp["months"]:
    m = exp["months"][cur]
    check(abs(A["C10"].value - m["income"] / 100) < 0.005, f"Analisi entrate mese {A['C10'].value} vs app {m['income']/100}")
    check(abs(A["C11"].value - m["expense"] / 100) < 0.005, f"Analisi uscite mese {A['C11'].value} vs app {m['expense']/100}")
    check(A["H5"].value == len(state["transactions"]), f"Controllo dati: transazioni {A['H5'].value}")
    check(A["H6"].value == 0 and A["H7"].value == 0, "Controllo dati: 0 date/valori non riconosciuti")
for r in range(4, 16):
    k = M[f"A{r}"].value.strftime("%Y-%m")
    if k in exp["months"]:
        m = exp["months"][k]
        ok = abs(M[f"B{r}"].value - m["income"] / 100) < 0.005 and abs(M[f"C{r}"].value - m["expense"] / 100) < 0.005
        check(ok, f"Mensile {k}: entrate {M[f'B{r}'].value:.2f}/{m['income']/100:.2f} uscite {M[f'C{r}'].value:.2f}/{m['expense']/100:.2f}")
K2 = calc["Cruscotto"]
print("Cruscotto:", K2["B7"].value, K2["F7"].value, K2["J7"].value, "|", K2["B23"].value)
print("\n%d failures" % len(fails)); sys.exit(1 if fails else 0)

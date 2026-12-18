"""Check the v3 analysis sheets (Mese, Anno, Confronto anni, Categoria) against values computed in Python.

Usage: python3 tests/verify_v3.py <exported.xlsx> <recalculated.xlsx>  (recalculate with LibreOffice first, see verify_export.py)
"""
import sys, datetime as dt
from openpyxl import load_workbook
src, calc = sys.argv[1], sys.argv[2]
raw = load_workbook(src); c = load_workbook(calc, data_only=True)
T = raw["Transazioni"]; Ccat = raw["Categorie"]
types = {Ccat.cell(r,1).value: Ccat.cell(r,2).value for r in range(2,22) if Ccat.cell(r,1).value}
tx = [(r[0], r[1], r[2], abs(r[3])) for r in T.iter_rows(min_row=2, max_col=4, values_only=True) if r[0]]
def tot(st, en, cat=None, typ=None):
    return sum(v for d,k,n,v in tx if st <= d < en and (cat is None or k==cat) and (typ is None or types.get(k,"Uscita")==typ))
fails=[]
def chk(lbl, got, exp):
    ok = abs((got or 0)-exp) < 0.01
    if not ok: fails.append(lbl)
    print(("OK  " if ok else "FAIL"), lbl, got, round(exp,2))
def m(y,mo): return dt.datetime(y,mo,1)
def add(d,k): y,mo = divmod(d.year*12+d.month-1+k,12); return dt.datetime(y,mo+1,1)
today = dt.date.today(); cur = m(today.year, today.month)
S = c["Mese"]
chk("Mese uscite", S["D8"].value, tot(cur, add(cur,1), typ="Uscita"))
chk("Mese entrate", S["D7"].value, tot(cur, add(cur,1), typ="Entrata"))
chk("Mese prima uscite", S["E8"].value, tot(add(cur,-1), cur, typ="Uscita"))
chk("Stesso mese anno prima uscite", S["H8"].value, tot(add(cur,-12), add(cur,-11), typ="Uscita"))
chk("Media 12m prima uscite", S["I8"].value, tot(add(cur,-12), cur, typ="Uscita")/12)
chk("Mese Spesa", S["D23"].value, tot(cur, add(cur,1), cat=S["B23"].value)); print(" (row23 =", S["B23"].value, ")")
chk("Mese N mov", S["D11"].value, sum(1 for d,*_ in tx if cur<=d<add(cur,1)))
Y = c["Anno"]; y0 = m(today.year,1)
chk("Anno uscite tot", Y["P8"].value, tot(y0, m(today.year+1,1), typ="Uscita"))
chk("Anno entrate tot", Y["P7"].value, tot(y0, m(today.year+1,1), typ="Entrata"))
chk("Anno mar uscite", Y["F8"].value, tot(m(today.year,3), m(today.year,4), typ="Uscita"))
chk("Anno "+str(Y["B13"].value)+" tot", Y["P13"].value, tot(y0, m(today.year+1,1), cat=Y["B13"].value))
V = c["Confronto anni"]; endA = dt.datetime.combine(today, dt.time())+dt.timedelta(days=1); endB = endA.replace(year=endA.year-1)
chk("Confronto uscite anno", V["D11"].value, tot(y0, endA, typ="Uscita"))
chk("Confronto uscite anno prima", V["E11"].value, tot(m(today.year-1,1), endB, typ="Uscita"))
G = c["Categoria"]; cat = G["C4"].value; st = add(cur,-11); en = add(cur,1)
chk(f"Categoria {cat} 12m", G["C10"].value, tot(st, en, cat=cat))
sel = sorted([v for d,k,n,v in tx if k==cat and st<=d<en], reverse=True)
chk("Categoria N", G["C12"].value, len(sel)); chk("Categoria max", G["C14"].value, sel[0] if sel else 0)
chk("Top10 #10", G["C45"].value, sel[9] if len(sel)>9 else 0)
chk("Categoria mese corrente", G["C31"].value, tot(cur, en, cat=cat))
print("Top3:", [(G[f"B{r}"].value, G[f"C{r}"].value, G[f"D{r}"].value) for r in (36,37,38)])
K = c["Cruscotto"]; print("Cruscotto:", K["B7"].value, K["F7"].value, K["J7"].value, "|", K["J18"].value)
errs = [(ws.title, x.coordinate, x.value) for ws in c for row in ws.iter_rows() for x in row if isinstance(x.value,str) and x.value.startswith(("#","Err:")) and x.value != "#"]
print("error cells:", errs[:10], len(errs))
print(len(fails), "failures"); sys.exit(1 if fails or errs else 0)

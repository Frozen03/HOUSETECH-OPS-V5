# HOUSETECH Ops V5.0

## Finance PRO · dokumenti in OneDrive

V **Nov dokument** najprej izberi vrsto dokumenta. Nato se odpre priprava
z izbiro **Ročni vnos**, **Samodejna priprava** ali **Iz datotek z AI**.
Ponudba in predračun uporabljata spisek načrtovanih del ali načrtovane količine
iz PZI; dnevnikov izvedenega dela ne uporabljata. Račun lahko pripraviš iz
projektnih dnevnikov, interni obračun iz projektov ali ljudi, dobropis iz
originalnega računa, avansni račun pa iz ponudbe/predračuna in vnesenega zneska.
Vse pripravljene postavke ostanejo uredljive pred shranjevanjem.

AI priprava podpira PDF (tudi skenirane strani), PNG in JPG ter dodatna
besedilna navodila. Omejitve: pet datotek, 25 MB na datoteko, 50 MB skupaj in
12 strani na PDF. Za slike in skenirane PDF-je potrebuje povezani AI model z
vidom (`GROQ_VISION_MODEL` oziroma model lastnega AI). Manjkajoče količine,
cene in DDV ostanejo za ročni pregled. Priprava ne izda dokumenta in ne objavi
cenika. Dodatni podatki dokumenta so zloženi pod razširljivimi nastavitvami.

Ločena panela **Ponudbe in PZI** in **Obračuni** sta odstranjena iz menija.
Ponudbe, predračuni in interni obračuni se pripravljajo v **Nov dokument**;
PZI ostaja ena od podlag za ponudbo/predračun. Shranjeni dokumenti so v
razširljivem delu **Dokumenti, pripravljeni v aplikaciji** (zadnjih pet po nastanku).
Vsaka povezana OneDrive mapa dobi svojo postavko v levem meniju neposredno
pod **Nov dokument** in svoj ločen panel z iskanjem ter osvežitvijo datotek.
Povezovanje in nastavitve map ostajajo v **Uvoz in AI**.

Ročni vnos uporablja pregleden **Popis postavk** z imenom, opisom, količino,
ceno na enoto, popustom in vrednostjo brez DDV. **Dodaj postavko** ali klik
na obstoječo postavko odpre stranski obrazec. Ta sproti izračuna znižano ceno
in skupni znesek. Preklic/Escape ohrani prejšnjo postavko. Izbira iz cenika in
vrsta dobave sta pod dodatnimi možnostmi. Na telefonu se postavke prikažejo
kot kartice.

Samodejno pripravljene postavke se prenesejo v **Ročni vnos**, kjer jih lahko
urejaš, dodajaš in brišeš. Nepopolne cene oziroma količine dopolni v ročnem vnosu; predlogi količin, ki še potrebujejo potrditev, ostanejo prazni. Naslovi sledijo
izbrani vrsti dokumenta. **Predogled PDF** odpre nov zavihek z možnostjo tiska
ali shranjevanja PDF.

Razdelek **Pregled DDV in shranjevanja** je odstranjen; samodejno shranjevanje
osnutka še vedno deluje.

V **Uvoz in AI** pri povezani mapi označi **PDF dokumenti v to mapo** in
shrani nastavitev. Vsaka vrsta (račun, ponudba, predračun, avansni račun,
dobropis, interni obračun) ima eno ciljno mapo; nova dodelitev nadomesti
prejšnjo. PDF se zapiše neposredno v povezano mapo, tudi če je na drugem
OneDrive pogonu. Ob spremembi cilja se poskusi prenesti tudi obstoječe
PDF-je, ustvarjene v aplikaciji. Napake in nepopolni dokumenti so označeni
za ponovni pregled. Brez določene mape ali potrditve zapisa dokument
ostane označen **PDF čaka na OneDrive**. Imena vsebujejo ID dokumenta,
da enake številke različnih dokumentov ne prepišejo drugih datotek.

**Izvorni dokumenti iz OneDrive se ne hranijo lokalno.** Povezovanje prebere
samo imena in metapodatke. Ob analizi se izbrane datoteke obdelajo v začasni
sistemski mapi, ki se izbriše takoj po obdelavi tudi ob napaki. Pregled uvoza
hrani samo prepoznane podatke, kontrolni odtis in OneDrive identiteto
izvirnika; potrditev prejetega računa ne ustvari trajne lokalne kopije PDF.
Ob zagonu se odstranijo stare kopije iz `inbound-files` in lokalne priloge
prejetih računov, za katere je shranjena identiteta izvirnika v OneDrive.

V **Uvoz in AI → Poveži mapo** vpiši naziv za prikaz ter pot od korena
povezanega OneDrive (npr. `Finance/Prejeti računi`) ali povezavo Deli.
Povezovanje prebere samo metapodatke, brez prenosa vsebine. Seznam je omejen
na 300 datotek, pet ravni podmap in 100 obiskanih map; ob omejitvi aplikacija
predlaga povezavo ožje mape. Microsoft račun mora imeti dostop do izbrane mape.

AI razvrsti mapo po nazivu in imenih datotek. Ob dvomu, mešani vsebini ali
nedosegljivem AI aplikacija postavi vprašanje. Odgovor **Shrani namen** se
trajno shrani za to mapo v `inbound-workspace.json` in velja tudi po ponovnem
zagonu ter osvežitvi. Namen lahko pozneje popraviš. Za vsebinsko analizo
izberi PDF/Excel/CSV: prejeti računi in stranke pripravijo pregled uvoza,
izdani računi in ceniki pa predloge za centralni cenik. Uvoz in objava cen
še vedno zahtevata pregled in potrditev. Druge datoteke ostanejo v evidenci imen.

Preverjanje: `node --test tests/finance-folders.test.cjs
tests/inbound-planning.test.cjs tests/settlements.test.cjs` (v eni vrstici).
Brskalniški preizkus z izoliranimi podatki: `node scripts/check-finance-documents.cjs`;
privzeto uporablja nameščeni Chrome, z `FINANCE_TEST_BROWSER=msedge` pa Edge.

## Testni podatki

Pri ustavljeni aplikaciji zaženi `npm run seed:demo`, nato `npm start`.
Ukaz doda `jon.rutar@gmail.com` (Jon Rutar) z vlogama `CEO` in `Owner`,
tri testne projekte, tri onemogočene testne sodelavce, material, dnevnike,
naloge in stranke. Testni zapisi imajo oznako `TEST` in `demo: true`.
Prijava poteka z obstoječo Google prijavo; geslo se ne ustvari.
Obstoječi podatki se ohranijo, spremenjene zbirke se varnostno kopirajo v
`DATA_DIR/backups/before-demo-*`. Ponovni zagon ukaza ne podvaja zapisov.
Ukaz upošteva `DATA_DIR` in `DATA_BACKEND`, tudi PostgreSQL.

Testni projekt **TEST – Naselje** vsebuje pet objektov, pet nalog (tudi teste in
meritve) ter 9 dnevnikov na devet datumov od 19. 10. do 4. 11. 2026.
Vsak vsebuje dva objekta in skupno 8 ur (07:00–15:00).

Owner/CEO zaključi projekt v **Projekti → izbrani projekt → Zaključi projekt**
ali v **Admin → Projekti → Zaključi projekt**. Projekt je nato v filtru
**Zaključeni**; dnevniki, objekti in datoteke ostanejo shranjeni. Z gumbom
**Ponovno odpri** ga vrne v aktivno stanje. Zaklep projekta se upravlja ločeno.

Opravljeno To-Do nalogo je mogoče ponovno odpreti prvih sedem dni (168 ur)
po zaključku. Po tem je potrditveno polje onemogočeno, strežnik pa zavrne
ponovno odprtje tudi prek API. Pravilo velja za vse vloge in za naloge v planu.
Naloge brez zabeleženega datuma zaključka ostanejo zaprte. Ponovna potrditev
že opravljene naloge ne podaljša roka.

Pri shranjevanju dnevnika aplikacija primerja material z dnevniki drugih
sodelavcev na istem projektu in objektu, tudi na prejšnje datume. Enak
kataloški ID, enak naziv ali zelo podoben naziv sproži pregled. Različne
dimenzije oziroma številčne oznake se pri primerjavi nazivov ločijo.
Okno pokaže sodelavca, datum, material in količino. Odgovor **Da, dodatna
poraba** ohrani material in dodatno zmanjša zalogo; **Ne, material je že
vpisan** izpusti samo izbrano materialno postavko, ure in delo pa ohrani.
Preklic ne shrani dnevnika. Odločitev se shrani pri dnevniku; brez odločitve
strežnik ne zapiše dnevnika in ne spremeni zaloge. Preverjanje velja za
običajni in hitri vnos ter za spremenjene materialne postavke pri urejanju.

Dnevnik je enoten za zaposlenega, projekt, datum in termin za vse vloge.
Objekti so shranjeni v `objectEntries`, ure pa enkrat na glavnem dnevniku.
Če isti zaposleni za isti termin doda drug objekt, se dopolni obstoječi dnevnik.
Enak ponovljen vnos se ne shrani še enkrat. Za spremembo že vpisanega objekta
ali neskladne ure uporabi Uredi; aplikacija vrne opozorilo namesto novega zapisa.
Različni projekti in različni termini ostanejo ločeni. Podroben pregled:
[PREGLED-DNEVNIKOV.md](PREGLED-DNEVNIKOV.md).

Zaščita pred večkratnimi kliki: izrecno določeni gumbi za shranjevanje v Ops
in Finance med celotnim postopkom zaklenejo svoje dejanje ter pokažejo stanje
obdelave. Ponovljeni kliki med obdelavo in kratko po njej ne zaženejo novega
shranjevanja. Po uspehu ali napaki se kontrolniki sprostijo. To vključuje
projekte, To-Do, dnevnike, material, prisotnost, plan, dopuste ter finančne
dokumente, stranke, prejete račune in transakcije. Obračuni imajo tudi lasten
zaklep. Pri dodajanju projekta in projektne To-Do naloge se po preverjanju
pravic uporablja še `Idempotency-Key`: ponovitev istega ključa vrne isti zapis.
Ta ožja strežniška zaščita velja 15 minut v trenutnem procesu; ne spreminja
globalnega delovanja drugih API poti ali podatkovnih zbirk.

Natančen prehod z V4.4 in osebni OneDrive: **[NAMESTITEV-V5.md](NAMESTITEV-V5.md)**.

Navodila za novo različico, Render, Neon, OneDrive in GroqCloud / lastni AI so v [HOUSETECH_OPS_V5.md](HOUSETECH_OPS_V5.md). Produkcijske podatke in obstoječe skrivnosti ohrani. Zagon: `npm start`. Za GroqCloud dodaj `GROQ_API_KEY` v Render Environment in v Finance Pro preveri povezavo.

Spodaj je ohranjen zgodovinski seznam sprememb prejšnjih različic.

## Kaj je novega (CHANGELOG)

### 🆕 Nova verzija (2025-08)
- **Registracija prisotnosti**
  - Odstranjen obvezen izbor **projekta** → prihod/odhod/malica se beleži tudi brez projekta.
  - Gumbi **Odhod**, **Začetek malice**, **Konec malice**, **Ponovni prihod** niso več na voljo, če uporabnik trenutno ni prijavljen (samo začetni “Prihod”).
- **Dnevnik del**
  - Input polje za **Aktivnost** je podaljšano in povečano → primerno za daljše opise (npr. “Montaža stikal, vtičnic, vleka kablov, štemanje…”).
  - Pravice za urejanje in brisanje:
    - **Vsak uporabnik** lahko ureja/briše **svoje** dnevnike.
    - **Owner/CEO** lahko urejata/brišeta **vse** dnevnike.
- Ostalo
  - Čiščenje UI: odstranjena polja, ki niso več relevantna (npr. projekt v prisotnosti).
  - Popravki konsistence vlog (`Owner`, `CEO`, `vodja`, `zaposlen`, `študent`).

---

### 📦 Prejšnja verzija (2025-07)
- Prijava z Google (GIS) → backend preveri ID token in izda JWT z vlogami.
- **Owner/CEO**:
  - vidita zavihek **Admin** (upravljanje uporabnikov/projektov),
  - vidita levi seznam projektov v **Dnevnik del**,
  - vidita zavihek **Poročila**.
- Navadni uporabniki:
  - ne vidijo Admin, ne vidijo Poročila,
  - v Dnevnik del ne vidijo levega projektnega panela.
- **Dnevnik del** podpira **več materialov** na vnos (Dodaj material).
- “Prijava” gumb izgine po uspešni prijavi; pokaže se **Odjava**.

---

## 🚀 Zagon

1. Konfiguracija (`server/.env`):
   ```env
   PORT=8787
   GOOGLE_CLIENT_ID=REPLACE_WITH_YOUR_CLIENT_ID.apps.googleusercontent.com
   JWT_SECRET=change_me_to_long_random_string

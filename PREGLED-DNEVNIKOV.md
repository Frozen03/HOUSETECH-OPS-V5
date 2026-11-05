# Pregled shranjevanja dnevnikov – 4. 11. 2026

Pregledana je lokalna aplikacija v tej delovni mapi, njena koda, aktivni lokalni
JSON podatki ter testi. Produkcijska baza ni bila dostopana. Lokalno je
uporabljen `local-json`; ob pregledu strežnik na vratih 8787 ni tekel.

## Zakaj sta sliki različni

V prvotnih testnih podatkih sem za Naselje ustvaril dva ločena vnosa na dan:
07:00–12:00 (5 ur) na prvem objektu in 12:00–15:00 (3 ure) na drugem objektu.
Zgodovina je pravilno prikazala dve kartici, ker sta to bila dva različna termina.
To ni bila omejitev vloge CEO/Owner ali podvajanje istih osmih ur. Testni podatki
pa niso ponazarjali želenega dnevnika z več objekti. To sem popravil.

Prikaz na drugi sliki predstavlja en zapis z več elementi `objectEntries`.
Ta struktura že prej ni bila omejena na s.p. Vloga s.p. omogoča lastni material,
ki ne zmanjšuje zaloge HOUSETECH; združevanje objektov je skupno vsem vlogam.

Vsi aktivni dnevniki so v eni zbirki `server/data/jobs.json`. Posamezna kartica
v zgodovini ni posebna datoteka ali posebna baza za objekt oziroma projekt.

## Kaj se dogaja ob shranjevanju

1. Običajni in hitri obrazec pripravita en zahtevek `/jobs`, z enimi urami,
   datumom, terminom in seznamom objektov. Urejanje uporablja `/jobs/:id`.
2. Strežnik preveri uporabnika, pravice, podatke in morebitne podobne materiale
   drugih sodelavcev. Dokler material ni potrjen, se dnevnik in zaloga ne spremenita.
3. `journalFields` zgradi `objectEntries`, sestavljeno besedilo `activity` in
   združeni pregled `materials`. Besedilo in ravni seznam materialov sta
   združljivostna prikaza istega vnosa, ne dodatna dnevnika ali dodatne ure.
4. Zaloga uporablja ravni seznam materiala in razliko med staro ter novo porabo.
   Obračun zaposlenih vzame `hours` enkrat na dnevnik. Objektni obračun vzame
   delo/material iz objektov; ne prišteje še enkrat ravnega seznama.
5. Pri lokalnem načinu je `jobs.json` aktivna shramba. Pri PostgreSQL je baza
   avtoritativna, JSON pa diskovna kopija. Varnostne kopije v `backups` se ne
   prištevajo k aktivnim dnevnikom.

## Ugotovitve v lokalnih podatkih

| Preverjanje | Pred popravkom testnih podatkov | Po popravku |
| --- | ---: | ---: |
| Vsi dnevniki | 21 | 12 |
| Dnevniki Naselja | 18 | 9 |
| Dnevniki z več objekti | 0 | 9 |
| Ure Naselja | 72 | 72 |
| Vse ure | 89 | 89 |
| Podvojeni ID-ji | 0 | 0 |
| Več zapisov istega zaposlenega/projekta/datuma/termina | 0 | 0 |

Trije začetni demo projekti so bili prav tako ustvarjeni istega dne in so skupaj
z Naseljem prikazovali nerealnih 25 ur enega testnega zaposlenega na 4. 11.
To je bila napaka testnega scenarija. Njihove nespremenjene demo vnose sem
premaknil na tri ločene oktobrske datume in jih zapisal z objektno strukturo.
Skupne ure so ohranjene. Uporabniško spremenjeni ali obračunani vnosi se pri
popravku demo podatkov preskočijo.

Naselje zdaj vsebuje en dnevnik na datum, 07:00–15:00, 8 ur skupaj, dve ločeni
objektni poglavji. Izvorna časovna intervala ostaneta v `sourceJournalIntervals`,
izvorna ID-ja v `mergedJobIds`. Zaloga in promet materiala se pri tem nista
spremenila. Izvirni `jobs.json` je varnostno kopiran v
`server/data/backups/before-demo-1793820266005-17fa57/jobs.json`.
Strojni pregled je v `server/data/logs/journal-audit-2026-11-04.json`.

## Popravljena zaščita

- Isti zaposleni + isti projekt + isti datum + isti termin in iste skupne ure:
  nov objekt se doda obstoječemu dnevniku; ure se ne seštejejo še enkrat.
- Ponovljen enak vnos oziroma ponovitev že dodanega objekta z enako vsebino je
  nespremenjen odgovor; ne nastane nov dnevnik ali dodatna poraba materiala.
- Če za že vpisani objekt pride drugačna vsebina, drugačne ure ali cena dela,
  aplikacija zahteva urejanje obstoječega vnosa. Urejanje ne sme ustvariti
  drugega dnevnika istega zaposlenega v istem projektnem terminu.
- Obračunani dnevniki se ne dopolnjujejo samodejno. Različni projekti, zaposleni,
  datumi in termini ostanejo ločeni. Brez ure od–do se termin ne ugiba.
- Zgodovina in pregled dnevnikov zdaj izrisujeta vsebino neposredno po objektih;
  zaposleni, skupne ure in termin so prikazani enkrat.
- Starejša migracija uporablja izbrani datum dela, ne starega časa oddaje;
  upošteva tudi povezave z delovnimi obračuni. Rezultat zagonske migracije se
  zdaj v PostgreSQL načinu zabeleži v transakcijo, da se ne obnavlja stara oblika.

## Preverjanje

Preverjeni so Owner, CEO, vodja, zaposleni, s.p. in študent. Preizkusi vključujejo
običajni/hitri obrazec, urejanje, ponovno pošiljanje, ohranitev ur, material po
objektih, premik zaloge samo za novo porabo, obračune, izvoz ter shrambo.
Celoten nabor testov je bil uspešen; dnevnik izvajanja je v
`server/data/logs/journal-full-tests.log`.
Končni rezultat: **77 uspešnih preizkusov, 0 napak**.

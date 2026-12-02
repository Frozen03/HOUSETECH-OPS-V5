# Sandbox – testni način

Sandbox je ločeno testno okolje aplikacije HOUSETECH Ops. Namenjen je preizkusu vmesnika in poteka dela brez produkcijskih podatkov. Prijava je izbira obstoječega uporabnika, finančna 2FA v tem načinu ni zahtevana, Google prijava pa ni obvezna.

Vklop je mogoč samo s strežniško okoljsko spremenljivko `HT_SANDBOX=true` in z oznako v podatkovni shrambi. Parameter v URL, glava HTTP, piškotek ali `localStorage` sandboxa ne morejo vklopiti.

## Varnostne plasti

Sandbox je vklopljen samo, če hkrati velja vse naslednje:

- `HT_SANDBOX=true`
- v shrambi obstaja berljiva oznaka `sandbox_meta.json` z zapisom `{ "sandbox": true, "createdAt": "..." }`
- `RENDER_SERVICE_NAME` ni `housetech-ops`
- `HT_PROD_DB_HOST`, `HT_PROD_GOOGLE_CLIENT_ID` in `HT_PROD_JWT_SHA256` so nastavljeni; prazen ali manjkajoč podatek sandbox izklopi
- gostitelj v `DATABASE_URL` ni na vejicah ločenem seznamu `HT_PROD_DB_HOST`
- `GOOGLE_CLIENT_ID`, če je nastavljen, ni enak `HT_PROD_GOOGLE_CLIENT_ID`
- SHA-256 od `JWT_SECRET` ni enak `HT_PROD_JWT_SHA256`
- `DATABASE_IMPORT_LOCAL` ni `true`
- `GROQ_API_KEY` ni nastavljen in niso nastavljene OneDrive poverilnice (`ONEDRIVE_CLIENT_ID`, `ONEDRIVE_CLIENT_SECRET`, `ONEDRIVE_REFRESH_TOKEN`)
- pri `DATA_BACKEND=postgres` ima URL `sslmode=require`, gostitelj pa ne vsebuje `-pooler`

Če je `HT_SANDBOX=true` in strežnik prepozna trdi produkcijski znak (ime storitve `housetech-ops`, produkcijski gostitelj baze, produkcijski Google client id ali produkcijski `JWT_SECRET`), se zagon zavrne z napako `Sandbox zavrnjen: ...`. V dnevnik se ne zapišejo skrivnosti, zgoščena vrednost `HT_PROD_JWT_SHA256` in ne celotni URL-ji; geslo, uporabniško ime in gostitelj se prekrijejo.

Če manjka `HT_PROD_DB_HOST`, `HT_PROD_GOOGLE_CLIENT_ID` ali `HT_PROD_JWT_SHA256`, sandbox ostane izklopljen. Dnevnik dobi vrstico `Sandbox ostane izklopljen: ... manjka.` brez vrednosti skrivnosti. Enako velja, če oznake ni ali je neberljiva. Aplikacija teče naprej kot običajno: v produkciji ostaneta obvezna Google prijava in finančna 2FA, poti `/sandbox/*` pa vrnejo 404.

Ko je sandbox vklopljen:

- finančna 2FA ni zahtevana
- `GOOGLE_CLIENT_ID` v `NODE_ENV=production` ni obvezen
- `GET /sandbox/login` pokaže aktivne uporabnike (ime in vloga) in naloži `GET /sandbox/login.js`. Politika strani je `script-src 'self'`, zato se skripta z istega izvora naloži. Klik pokliče `POST /sandbox/switch` kot JSON, nastavi piškotek `housetech_session`, v `localStorage` zapiše `jwt` in `me`, pobriše `finance_token` in odpre `/`. Brez skripte obrazec še vedno pošlje prijavo in preusmeri `303` na `/`
- `GET /sandbox/switch` in `POST /sandbox/switch` sta hitri preklop na obstoječega uporabnika. `Accept: application/json` vrne `{ access_token, user }` in nastavi piškotek; navaden obrazec ostane `303` na `/`. `GET /sandbox/login.js` obstaja samo, ko je sandbox vklopljen
- prijava novega uporabnika ne ustvari; neznan ali onemogočen račun dobi 404
- lastnik druge uporabnike doda v običajnem vmesniku aplikacije
- v HTML odgovore se vstavi pasica `SANDBOX – testni način` s povezavo na `/sandbox/login`
- odgovori nosijo glavo `X-Robots-Tag: noindex`
- `GET /sandbox/version` vrne commit (`RENDER_GIT_COMMIT` ali `git`), zastavico sandbox, vrsto shrambe in `createdAt` oznake

## Kako Jon gostuje sandbox

Produkcijski Blueprint (`render.yaml`, storitev `housetech-ops`) ostane nedotaknjen. Sandbox je nova, ločena spletna storitev. Datoteka `render.sandbox.yaml` je samo referenca in se ne sme povezati s produkcijskim Blueprintom.

Ime storitve naj ima naključen konec, na primer `housetech-sandbox-k7q2`. Ime `housetech-ops` zagon zavrne.

### 1. Neon

Ustvari nov projekt Neon z imenom `housetech-sandbox`. Produkcijskega projekta, veje ali baze ne uporabljaj.

Za povezavo vzemi neposredni niz (direct), ne niza s `-pooler`. V URL dodaj `sslmode=require`.

Oblika (vrednosti so tvoje, iz sandbox projekta):

`postgresql://USER:PASSWORD@ep-....eu-central-1.aws.neon.tech/neondb?sslmode=require`

### 2. Render

Nova Web Service, ročno v Renderju, ne prek Blueprinta:

- repozitorij te aplikacije
- veja `beta`
- regija Frankfurt
- plan Free
- build: `npm ci --omit=dev`
- start: `npm start`
- health check: `/health`
- samodejna objava (auto-deploy): izklopljena

Trajnega diska ni. Free plan ga ne da, zato je `DATA_DIR` začasna mapa.

Okoljske spremenljivke:

| Ključ | Vrednost |
| --- | --- |
| `NODE_ENV` | `production` |
| `NODE_VERSION` | `22.13.0` |
| `DATA_BACKEND` | `postgres` |
| `DATABASE_URL` | neposredni Neon URL sandbox projekta s `sslmode=require` |
| `DATA_DIR` | `/tmp/ht-data` |
| `JWT_SECRET` | lasten skrivni niz, dolg vsaj 32 znakov, drugačen od produkcije |
| `CORS_ORIGIN` | URL sandbox storitve, npr. `https://housetech-sandbox-k7q2.onrender.com` |
| `HT_SANDBOX` | `true` |
| `HT_SANDBOX_OWNER_NAME` | prikazno ime edinega začetnega lastnika |
| `HT_PROD_DB_HOST` | obvezno: gostitelji produkcijskih baz, ločeni z vejico |
| `HT_PROD_GOOGLE_CLIENT_ID` | obvezno: produkcijski Google client id, samo za primerjavo |
| `HT_PROD_JWT_SHA256` | obvezno: hex SHA-256 produkcijskega `JWT_SECRET`, samo za primerjavo |

Ne nastavi:

- `GROQ_API_KEY`
- `ONEDRIVE_CLIENT_ID`, `ONEDRIVE_CLIENT_SECRET`, `ONEDRIVE_REFRESH_TOKEN`
- produkcijskega `DATABASE_URL`
- produkcijskega `GOOGLE_CLIENT_ID` (polje lahko izpustiš)
- `DATABASE_IMPORT_LOCAL`

`HT_PROD_JWT_SHA256` izračunaj na svojem računalniku. Skrivnosti ne prilepi v klepet, dnevnik ali repozitorij. Zgoščena vrednost, ki jo ukaz izpiše, gre samo v okolje sandbox storitve:

```bash
node -e "console.log(require('crypto').createHash('sha256').update(process.argv[1]).digest('hex'))" '<secret>'
```

Namesto `<secret>` vstavi produkcijski `JWT_SECRET`. Izpis je 64 znakov hex. Če se ujema s `JWT_SECRET` na sandboxu, se strežnik noče zagnati.

### 3. Enkratni `sandbox:init`

Prazna Postgres baza se ne zažene, dokler v njej ni zbirk: strežnik javi, da je baza prazna. Zato enkrat, preden storitev uspešno vstane, na zaupanja vrednem računalniku zaženi init proti sandbox bazi. Strežnik naj medtem ne teče.

```bash
HT_SANDBOX=true \
DATA_BACKEND=postgres \
DATABASE_URL='postgresql://...direct-host.../neondb?sslmode=require' \
DATA_DIR=/tmp/ht-sandbox-init \
HT_SANDBOX_OWNER_NAME='Ime Priimek' \
HT_PROD_DB_HOST='produkcijski-gostitelj.neon.tech' \
HT_PROD_GOOGLE_CLIENT_ID='produkcijski-client-id' \
HT_PROD_JWT_SHA256='64-znakovni-hex-odtis-produkcijskega-jwt' \
npm run sandbox:init
```

Ukaz zahteva `HT_SANDBOX=true`, opravi iste varnostne preglede in piše samo v prazno shrambo. Če že obstajajo uporabniki, projekti ali finančni dokumenti, se ustavi in ničesar ne prepiše.

Ustvari samo:

- oznako `sandbox_meta.json` (`sandbox: true` in `createdAt`)
- enega uporabnika z vlogo Owner

E-pošta lastnika je `<slug>@example.invalid`. Slug nastane iz `HT_SANDBOX_OWNER_NAME` (male črke, brez šumnikov, presledki postanejo vezaji). Drugih podatkov ukaz ne doda.

Lastnik se prijavi na `/sandbox/login` in ostale uporabnike ustvari v običajnem vmesniku.

Nato zaženi oziroma ponovno zaženi Render storitev. Preveri `/health` in `/sandbox/version`. V brskalniku mora biti vidna pasica `SANDBOX – testni način`.

Lokalni preizkus brez baze, samo za razvoj:

```bash
HT_SANDBOX=true HT_SANDBOX_OWNER_NAME='Ime Priimek' DATA_BACKEND=local-json DATA_DIR=/tmp/ht-sandbox \
HT_PROD_DB_HOST='produkcijski-gostitelj.neon.tech' \
HT_PROD_GOOGLE_CLIENT_ID='produkcijski-client-id' \
HT_PROD_JWT_SHA256='64-znakovni-hex-odtis-produkcijskega-jwt' \
npm run sandbox:init
HT_SANDBOX=true DATA_BACKEND=local-json DATA_DIR=/tmp/ht-sandbox \
HT_PROD_DB_HOST='produkcijski-gostitelj.neon.tech' \
HT_PROD_GOOGLE_CLIENT_ID='produkcijski-client-id' \
HT_PROD_JWT_SHA256='64-znakovni-hex-odtis-produkcijskega-jwt' \
npm start
```

## Ponastavitev

Nova prazna Neon veja ali nova baza, nato znova `npm run sandbox:init`. Produkcijske baze v sandbox ne kopiraj. Init obstoječih podatkov ne briše: če shramba ni prazna, ukaz zavrne.

## Znane omejitve

- Render Free po približno 15 minutah brez prometa storitev uspava. Prvi klic po spanju traja dlje.
- Disk je začasen. `DATA_DIR=/tmp/ht-data` se ob ponovnem zagonu izprazni, zato se naložene datoteke in PDF-ji izgubijo. Zapisi v Neon bazi ostanejo.
- Neon Free ima približno 0,5–1 GB prostora.
- V sandboxu ni Groq AI in ni OneDrive povezave.
- Samodejna objava iz veje `beta` je izklopljena; razmestitev sprožiš ročno.

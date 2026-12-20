# LEG-10 · davčna pristojnost in izolacija podjetja

Za obstoječo eno namestitev brez oznake ostane privzeto delovanje. Nova ločena namestitev ima eno podjetje na strežniški proces, svoj DATA_DIR, lasten JWT_SECRET, lastno domeno za piškotke in po potrebi ločeno bazo PostgreSQL. Preklop najemnikov v skupni bazi ni del te izvedbe.

| Spremenljivka | Namen | Primer sintetične namestitve |
| --- | --- | --- |
| HT_COMPANY_ID | Enolična identiteta namestitve in ciljno podjetje seje | local-a |
| HT_TAX_JURISDICTION | Davčna pristojnost podjetja | SI |
| HT_DEFAULT_CURRENCY | Privzeta valuta, brez samodejne pretvorbe | EUR |
| HT_DEFAULT_LANGUAGE | Jezik uporabnika, ne vpliva na izbiro davčne zakonodaje | en |

Pri uporabi teh nastavitev sta obvezna ID in pristojnost. Pri praznem imeniku nastane `ht-company.json`. Obstoječega imenika brez oznake sistem ne pripiše podjetju. Za selitev obstoječih podatkov je treba najprej ločeno preveriti lastništvo. Obnova z napačno oznako se ustavi pred objavo kopije. Enako velja za podatke iz PostgreSQL pred prevzemom pisca in nalaganjem podatkov. Ob prvi inicializaciji nove prazne baze veljajo obstoječe zahteve za uvoz lokalne shrambe.

Stranka ne more nastaviti registra podjetij ali zamenjati podjetja s parametrom dokumenta. V podprti namestitvi SI lahko spremeni jezik, brez potrjene valute pa izdaja ni dovoljena. AT, HR, IT, DE in neznane države ostanejo nepodprte. Oznaka jezika sama po sebi ne pomeni prevoda aplikacije.

Preverjanje z ukazom `node --test tests/legal-company.test.cjs` zažene dva lokalna procesa z isto sintetično identiteto uporabnika in istim testnim ključem, preveri obe smeri zamenjave seje, enak ID dokumenta v različnih shrambah, zavrnjeno izdajo, ločene osnutke, zaščito obnovitve in preverjanje oznake v PGlite. Ne uporablja produkcijskih podatkov.

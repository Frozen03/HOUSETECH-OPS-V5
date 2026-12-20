# STAB02 · Preizkušena obnova v ločeno shrambo

Izhodišče `beta_vAi` pri `aee6585`, 20. 12. 2026. Uporabi ustavljeno instanco, ločen disk in novo prazno bazo. Kopije vsebujejo zasebne podatke, zato jih hrani na šifrirani lokaciji z omejenim dostopom. Skripta ne šifrira. Kontrolno vsoto popisa hrani ločeno.

1. Ustavi tudi opravila za uvoz. Izrecno nastavi DATA_BACKEND na local-json ali postgres ter iste varovalke okolja kot pri zagonu. Skripta bere okolje procesa. PostgreSQL potrebuje neposredni DATABASE_URL. Imenik vira je DATA_DIR z vsemi priponkami.
2. Ustvari kopijo z ukazom spodaj. Shranita se popis in vsebina brez vrhnjih map logs in backups. Zunanje datoteke v OneDrive potrebujejo ločeno kopijo. PostgreSQL je avtoritativen za zbirke. Skripta preveri zaklep, konsistentno prebere bazo in preveri spremembe datotek.
3. Za obnovo uporabi ISTO vrsto okolja, novo pot in pri PostgreSQL spremeni DATABASE_URL na novo, prazno bazo. Obstoječih zbirk ne prepisuj. Uporabi shranjeni SHA-256. Preveri število datotek, zneske, zgodovino, priponke in kontrolni zagon.
4. Migracijo dnevnikov preveri na delovni kopiji. Za lokalni JSON po pregledu uporabi --apply in ponovi suhi zagon. Pri PostgreSQL ne popravljaj lokalnega zrcala. Migracijo izvedi prek običajnega zagona na obnovljeni instanci in preveri tudi drugi zagon.
5. Ob neuspehu ohrani stari par disk/baza in staro različico aplikacije. Za povrnitev preklopi na izvorni par ali ponovi obnovo iz popisa v še en čist par. Med preverjanjem ne dovoli novih poslovnih vpisov. Prekinitev med objavo mape in COMMIT lahko pusti neuporabljeno mapo ali negotov izid potrditve. Takrat ne zaženi instance, preveri obe shrambi in ponovi v novem paru.

```sh
node scripts/recovery.cjs backup "$DATA_DIR" "$NEW_BACKUP"
node scripts/recovery.cjs restore "$NEW_BACKUP" "$NEW_DATA_DIR" "$MANIFEST_SHA256"
node scripts/migrate-journals.cjs --file "$NEW_DATA_DIR/jobs.json"
node --test --test-concurrency=2 --test-reporter=tap tests/{stab02,v5-storage,infra-lock1-advisory-lock,sandbox,journal-migration}.test.cjs
```

32 uspešnih, 0 neuspešnih. Sintetični preizkus JSON in PGlite vključuje okvaro priponke, prekinitev zapisa v bazo, ponovitev migracije ter povrnitev izvirnih zapisov. Pri zagonu sandboxa s PostgreSQL se oznaka preveri v bazi še pred prevzemom zaklepa. Obnova na gostovanju ni bila izvedena.

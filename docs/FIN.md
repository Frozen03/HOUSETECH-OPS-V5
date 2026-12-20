# Finance PRO na beta_vAi

Izhodišče je `c8001c4` po F9. Vzorec pred spremembami je prestal 116/116 testov. Predloge in dejanske izdaje preverjamo ločeno s sintetičnimi podatki v izolirani shrambi. Seznam datotek in identifikatorjev je dostopen z `git log --reverse --name-only c8001c4..HEAD`.

## FIN-F0 · Davčni pregled in sklic

V Dokumentih pod DDV je sprotna povratna informacija za sklic. Prepozen odziv predhodnega samodejnega pregleda ne sme nadomestiti novega. V nastavitvah dokumentov ni več polja za mesečni pribitek. Pri sklicu SI00 ostajajo omejitve modela in izrecni SI99 ostaja brez vsebine. Davčne odločitve ostanejo v LEG. Omejitev samodejnega pribitka je pravilo aplikacije. Izrecen mesečni pribitek v plačilni predlogi ali opombah zahteva popravek pred izdajo. Prosto besedilo ni nadomestilo za pravno presojo.

Pregled virov 20. 12. 2026 zajema [ZDDV-1, 33., 41., 76.a in 82. člen](https://pisrs.si/pregledPredpisa?id=ZAKO4701), [pravilnik, 139. člen](https://pisrs.si/pregledPredpisa?id=PRAV7542), [ZPOMZO-1A](https://www.uradni-list.si/glasilo-uradni-list-rs/vsebina/2006-01-4492) in [pravila ZBS](https://www.zbs-giz.si/wp-content/uploads/2023/12/Pravila-za-oblikovanje-in-uporabo-standardiziranih-referenc-pri-opravljanju-placilnih-storitev-verzija-1.4.pdf). Stopnje zamudnih obresti nismo vpisali.

`node --test --test-concurrency=2 tests/{fin-f0-tax-integration,finance-calc,legal-document-check,upn-qr,fin-f2-fields-validation,finance-advance-paid-date,fin-f4-docflow}.test.cjs` je uspel 60/60. `node --test --test-name-pattern=FIN-F0 scripts/audit-sandbox.cjs` je uspel 1/1. Za brskalniške teste nastavi CHROMIUM_PATH na lokalni Chromium.

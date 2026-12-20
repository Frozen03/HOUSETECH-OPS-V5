# Pregled izdaje pravil

V Manager PRO pod Skladnost so prikazani viri, datum preverjanja, razlike glede na izhodišče, različica tabele in prstni odtis paketa. Začetni zapis SI-2026.2 na razvojni veji dokumentira preizkušeno stanje. Ne predstavlja poslovne potrditve ali dovoljenja za produkcijo.

1. Na razvojni veji spremeni vire in tabelo ter zvišaj različico. Ohrani stare posnetke. Z ukazom `node scripts/legal-review.cjs aee6585` primerjaj trenutno delovno kopijo z izhodiščem tega pregleda. Za naslednjo izdajo uporabi SHA zadnje sprejete različice. Izpis pokaže dodana in odstranjena pravila, spremembe polj in razliko med tabelama. Izhodna koda 2 označi neskladje ali manjkajoč dvig različice.
2. Preveri uradni vir in veljavnost ter zaženi pravne, finančne in integracijske teste. Računovodja preveri nove primere. Nepotrjene postavke obdrži v stanju `draft`.
3. Predlog v Git mora vključiti pregledan zapis `version`, `sha256` in `changes` iz poročila v `server/legal/release-si.json`. Skripta ga sama ne spreminja. Ponovi primerjavo in preveri izhodno kodo 0. Lastnik ali CEO po prijavi z 2FA pregleda celoten diff in izrecno potrdi zadnji commit. Sprememba vsebine zahteva nov pregled. Zavrnjenega predloga se ne združi.
4. Odobritev in zahteva po 2FA sta odgovornost postopka v Git. Program primerja prstni odtis ob zagonu. Sam ne dokazuje identitete pregledovalca. Spletna pot za aktivacijo ne obstaja. Sprememba tabele ali pravil brez usklajenega zapisa blokira izdajo. Stari posnetki se preverjajo s shranjenimi podatki, tudi kadar aktivna različica odstopa.

Kontrolna vsota zazna poškodbo. Zaščita pred pooblaščenim prepisom obeh datotek zahteva nadzor dostopa v Git in neodvisne varnostne kopije. Nova izdaja shrani še datum davčnega dogodka, osnove in DDV po skupinah, tabelo in kontrolno vsoto podatkov dokumenta. Starih posnetkov brez teh polj ne dopolnjuj za nazaj.

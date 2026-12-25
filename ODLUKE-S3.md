# Odluke - Spirala 3

## 1. Atomičan upis

Direktan upis preko `writeFile` nije siguran jer mijenja postojeću datoteku na licu mjesta (prvo je isprazni pa upisuje novi sadržaj). Ako dođe do prekida rada, greške na disku ili pada servera u toku upisa, `data/mjerenja.json` može ostati prazan ili polovično upisan, pa podaci više nisu validan JSON i prethodno stanje je izgubljeno.

U `server.js` je to riješeno funkcijom `snimiMjerenjaAtomicno`:
1. Novi JSON sadržaj se prvo upisuje u privremenu datoteku sa jedinstvenim imenom (`data/mjerenja.<uuid>.tmp`).
2. Nad privremenom datotekom se poziva `handle.sync()` kako bi podaci bili stvarno zapisani na disk, a zatim se datoteka zatvara.
3. Na kraju se poziva `fs.rename(tempPutanja, DATA_FILE)`, što na istom fajl-sistemu zamjenjuje pokazivač na datoteku u jednom koraku.

Ako server padne usred upisa, `data/mjerenja.json` ostaje netaknut sa starim validnim podacima, a na disku eventualno ostane samo nedovršena `.tmp` datoteka. U slučaju hvatanja greške u `catch` bloku, ta privremena datoteka se briše preko `fs.unlink`.

## 2. Race condition

Iako je Node.js event loop jednonitan, asinhroni pozivi poput `fs.readFile` i pisanja na disk privremeno predaju kontrolu nazad event loop-u dok čekaju završetak I/O operacije. Bez dodatne zaštite, dva istovremena `POST /api/mjerenja` zahtjeva mogla bi oba pročitati isto staro stanje iz `data/mjerenja.json`, izračunati isti `max + 1` ID, i drugi upis bi pregazio prvi.

Zbog toga su sve operacije nad podacima i zaključavanjima propuštene kroz red izvršavanja `izvrsiSekvencijalno` zasnovan na ulančavanju Promise objekata (`redOperacija = zadatak.catch(() => {})`). Dok prvi `POST` ne završi čitanje, računanje ID-a i atomični upis na disk, drugi zahtjev čeka u redu i tek onda čita ažurirani fajl, čime se sprječava dupliranje ID-eva i gubitak podataka.

## 3. Zaključavanje

Zaključavanje je globalno po korisniku (jedan `userId` može držati najviše jedno zaključano mjerenje u `zakljucavanja = new Map()`) kako jedan korisnik ne bi mogao zauzeti više zapisa odjednom i blokirati rad drugima, posebno ako zaboravi ručno otključati prethodni zapis. U aplikaciji se u jednom trenutku ionako uređuje ili briše jedno mjerenje, pa zaključavanje novog automatski oslobađa staro preko funkcije `oslobodiLockKorisnika`.

Glavne posljedice ovakvog pristupa su:
- Isti korisnik ne može paralelno uređivati dva različita mjerenja (zaključavanje drugog odmah oslobađa prvo za ostale korisnike).
- Ako pokušaj zaključavanja drugog mjerenja ne uspije (npr. `404` ili `409`), stari lock korisnika se ne gubi jer se provjere rade prije oslobađanja.
- Pošto se mapa čuva u RAM memoriji, sva zaključavanja se brišu prilikom restarta servera.

Na frontend-u se `userId` čuva u `sessionStorage`, tako da dva otvorena taba u pregledniku nastupaju kao dva različita korisnika.

## 4. XSS zaštita

Za rendering HTML stranica na serveru koristi se template engine EJS (`views/index.ejs` i `views/izvjestaj.ejs`) umjesto ručnog spajanja HTML stringova. Kod ispisa dinamičkih podataka koristi se `<%= ... %>` oznaka, koja automatski escape-uje posebne HTML znakove (`<`, `>`, `&`, `"`, `'`) u HTML entitete (za razliku od `<%- ... %>` koji ubacuje sirovi HTML).

Primjer iz `views/index.ejs`:

```ejs
<tr data-id="<%= m.id %>">
    <td data-column="energent"><%= formatirajEnergent(m.energent) %></td>
</tr>
```

Ili iz `views/izvjestaj.ejs`:

```ejs
<td><%= a.razlog %></td>
```

Ako bi se u polju pojavio zlonamjerni sadržaj kao `<script>alert(1)</script>`, EJS bi ga pretvorio u `&lt;script&gt;alert(1)&lt;/script&gt;`, pa ga preglednik prikazuje kao običan tekst umjesto da izvrši skriptu. Na klijentskoj strani se iz istog razloga koriste `textContent` upisi (npr. za `#poruke` i ćelije tabele) umjesto `innerHTML`.

## 5. Sinhronizacija ID-eva

Backend generiše cjelobrojne ID-eve od `1` kao `max + 1` i čuva ih u `data/mjerenja.json`. Prilikom učitavanja rute `GET /`, `views/index.ejs` svakom redu tabele postavlja `data-id="<%= m.id %>"`, tako da `Evidencija.js` u `ucitajMjerenja()` preuzima tačno te ID-eve direktno iz DOM-a.

Kod dodavanja novog mjerenja, `js/app.js` prvo šalje podatke na `POST /api/mjerenja` i tek po dobijanju odgovora `200` prosljeđuje `odgovor.id` sa servera u `evidencija.dodajMjerenje({ id: idSaServera, ... })`. Zbog toga su u `Evidencija.js` urađene sljedeće prilagodbe:
- `dodajMjerenje` prihvata opcioni `obj.id` i provjerava da ne postoji duplikat.
- `generisiId()` kao rezervna opcija računa `max + 1` umjesto ranijeg formata `mjerenje-N`.
- U `ukloniMjerenje` i `azurirajMjerenje` poređenja rade preko `String(id)` kako bi brojčani ID sa servera i string vrijednost iz `dataset.id` uvijek odgovarali.

(function () {
    const tabela = document.querySelector('table[data-testid="tabela"]');
    const tbody = tabela.querySelector("tbody");

    const forma = document.querySelector('[data-testid="forma"]');
    const poruke = document.querySelector('[data-testid="poruke"]');

    const karticaEmisija = document.querySelector('[data-testid="kartica-emisija"]');
    const karticaUsteda = document.querySelector('[data-testid="kartica-usteda"]');
    const karticaStatus = document.querySelector('[data-testid="kartica-status"]');
    const dugmeIzveziCsv = document.querySelector("#izvezi-csv");

    const tekucaGodina = new Date().getFullYear();
    const poljeDatum = forma.elements["datum"] || forma.querySelector('input[type="date"]');
    if (poljeDatum) {
        poljeDatum.min = `${tekucaGodina}-01-01`;
        poljeDatum.max = `${tekucaGodina}-12-31`;
    }

    function dobaviUserId() {
        const kljuc = "ecotrack_user_id";
        try {
            const sacuvani = Number(sessionStorage.getItem(kljuc));
            if (Number.isSafeInteger(sacuvani) && sacuvani >= 1) {
                return sacuvani;
            }
            const novi = Math.floor(Math.random() * 1000000) + 1;
            sessionStorage.setItem(kljuc, String(novi));
            return novi;
        } catch {
            return Math.floor(Math.random() * 1000000) + 1;
        }
    }

    const USER_ID = dobaviUserId();
    const evidencija = Evidencija(tabela);

    function formatirajBroj(broj) {
        return broj.toFixed(2).replace(".", ",");
    }

    function parsirajISODatum(isoDatum) {
        if (typeof isoDatum !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(isoDatum)) {
            return new Date(NaN);
        }

        const [godina, mjesec, dan] = isoDatum.split("-").map(Number);
        return new Date(godina, mjesec - 1, dan);
    }

    function azurirajKartice() {
        const ukupnaEmisija = evidencija.dajUkupnuEmisiju();
        const usteda = ukupnaEmisija * 0.20;
        const mjerenja = evidencija.dajMjerenja();

        const postojiIncident = mjerenja.some(
            mjerenje => mjerenje.incident === true
        );

        karticaEmisija.textContent = `${formatirajBroj(ukupnaEmisija)} kg`;
        karticaUsteda.textContent = `${formatirajBroj(usteda)} kg`;
        karticaStatus.textContent = postojiIncident ? "Kritično" : "Normalno";
    }

    function dodajDugmeZaBrisanje(red) {
        const celija = red.querySelector('[data-column="akcije"]');

        if (!celija) {
            return;
        }

        const dugme = document.createElement("button");

        dugme.type = "button";
        dugme.className = "delete-button";
        dugme.textContent = "Obriši";
        dugme.dataset.akcija = "obrisi";
        dugme.setAttribute("aria-label", `Obriši mjerenje ${red.dataset.id}`);

        celija.appendChild(dugme);
    }

    Array.from(tbody.rows).forEach(red => {
        if (red.dataset.id) {
            dodajDugmeZaBrisanje(red);
        }
    });

    azurirajKartice();

    let slanjeUtoku = false;
    const brisanjeUToku = new Set();

    forma.addEventListener("submit", function (event) {
        event.preventDefault();

        if (slanjeUtoku) {
            return;
        }

        const energent = forma.elements["energent"].value;
        const kolicinaVrijednost = forma.elements["kolicina"].value.trim();
        const kolicina = kolicinaVrijednost === ""
            ? null
            : Number(kolicinaVrijednost.replace(",", "."));
        const datum = forma.elements["datum"].value.trim();
        const incident = Boolean(forma.elements["incident"].checked);

        slanjeUtoku = true;

        PoziviAjax.dodajMjerenje(
            {
                energent,
                kolicina,
                datum,
                incident
            },
            function (status, odgovor) {
                setTimeout(() => {
                    slanjeUtoku = false;
                }, 300);

                if (status === 400) {
                    const greske = odgovor && Array.isArray(odgovor.greske)
                        ? odgovor.greske
                        : [];

                    if (greske.length > 0) {
                        poruke.textContent = greske
                            .map(greska => greska.poruka)
                            .join("\n");

                        const prvoPolje = forma.elements[greske[0].polje];
                        if (prvoPolje && typeof prvoPolje.focus === "function") {
                            prvoPolje.focus();
                        }
                    } else {
                        poruke.textContent = (odgovor && odgovor.message)
                            ? odgovor.message
                            : "Neispravan unos mjerenja.";
                    }

                    return;
                }

                if (status !== 200 || !odgovor || typeof odgovor !== "object") {
                    poruke.textContent = (odgovor && odgovor.message)
                        ? odgovor.message
                        : "Greška prilikom spremanja mjerenja na server.";
                    return;
                }

                const serverskoMjerenje = odgovor.mjerenje && typeof odgovor.mjerenje === "object"
                    ? odgovor.mjerenje
                    : null;
                const idSaServera = odgovor.id !== undefined
                    ? odgovor.id
                    : (serverskoMjerenje ? serverskoMjerenje.id : undefined);

                if (idSaServera === undefined || idSaServera === null) {
                    poruke.textContent = "Server nije vratio ID novog mjerenja.";
                    return;
                }

                const rezultat = evidencija.dodajMjerenje({
                    id: idSaServera,
                    energent: serverskoMjerenje ? serverskoMjerenje.energent : energent,
                    kolicina: serverskoMjerenje ? Number(serverskoMjerenje.kolicina) : kolicina,
                    datum: parsirajISODatum(serverskoMjerenje ? serverskoMjerenje.datum : datum),
                    incident: serverskoMjerenje ? serverskoMjerenje.incident : incident
                });

                if (!rezultat.uspjesno) {
                    poruke.textContent = rezultat.greske
                        .map(greska => greska.poruka)
                        .join("\n");
                    return;
                }

                const idString = String(idSaServera);
                const svaMjerenja = evidencija.dajMjerenja();
                const novoMjerenje = svaMjerenja.find(m => String(m.id) === idString)
                    || svaMjerenja[svaMjerenja.length - 1];

                const noviRed = Array.from(tbody.rows).find(
                    red => red.dataset.id === idString
                );

                if (noviRed) {
                    dodajDugmeZaBrisanje(noviRed);
                    noviRed.classList.add("--new");

                    setTimeout(() => {
                        noviRed.classList.remove("--new");
                    }, 2000);
                }

                azurirajKartice();
                forma.reset();

                poruke.textContent = "Mjerenje je uspješno dodano.";

                const dogadjaj = new CustomEvent("mjerenje:dodano", {
                    bubbles: true,
                    detail: {
                        mjerenje: novoMjerenje
                    }
                });

                tabela.dispatchEvent(dogadjaj);
            }
        );
    });

    tbody.addEventListener("click", function (event) {
        const dugme = event.target.closest('button[data-akcija="obrisi"]');

        if (!dugme) {
            return;
        }

        const red = dugme.closest("tr");
        const id = red.dataset.id;

        if (!id || brisanjeUToku.has(id)) {
            return;
        }

        const idZaApi = /^\d+$/.test(id) ? Number(id) : id;
        brisanjeUToku.add(id);
        dugme.disabled = true;

        PoziviAjax.zakljucajMjerenje(idZaApi, USER_ID, function (lockStatus, lockOdgovor) {
            if (lockStatus !== 200) {
                brisanjeUToku.delete(id);
                dugme.disabled = false;
                poruke.textContent = (lockOdgovor && lockOdgovor.message)
                    ? lockOdgovor.message
                    : "Mjerenje nije moguće zaključati za brisanje.";
                return;
            }

            PoziviAjax.obrisiMjerenje(idZaApi, USER_ID, function (deleteStatus, deleteOdgovor) {
                if (deleteStatus !== 200) {
                    PoziviAjax.otkljucajMjerenje(idZaApi, USER_ID, function () {});
                    brisanjeUToku.delete(id);
                    dugme.disabled = false;
                    poruke.textContent = (deleteOdgovor && deleteOdgovor.message)
                        ? deleteOdgovor.message
                        : "Mjerenje nije moguće obrisati.";
                    return;
                }

                brisanjeUToku.delete(id);

                const uspjesno = evidencija.ukloniMjerenje(id);
                if (!uspjesno) {
                    poruke.textContent = "Mjerenje je obrisano na serveru, ali red nije pronađen u tabeli.";
                    return;
                }

                azurirajKartice();
                poruke.textContent = "Mjerenje je uspješno obrisano.";

                const dogadjaj = new CustomEvent("mjerenje:uklonjeno", {
                    bubbles: true,
                    detail: {
                        id
                    }
                });

                tabela.dispatchEvent(dogadjaj);
            });
        });
    });

    if (dugmeIzveziCsv) {
        dugmeIzveziCsv.addEventListener("click", function () {
            const uspjesno = evidencija.izveziKaoCSV();
            poruke.textContent = uspjesno
                ? "CSV izvještaj je uspješno preuzet."
                : "Greška pri izvozu CSV izvještaja.";
        });
    }
})();

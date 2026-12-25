const express = require("express");
const fs = require("fs").promises;
const path = require("path");
const crypto = require("crypto");

const app = express();
const PORT = process.env.PORT || 3000;

const DATA_DIR = path.join(__dirname, "data");
const DATA_FILE = path.join(DATA_DIR, "mjerenja.json");
const DOZVOLJENI_ENERGENTI = ["struja", "plin", "voda"];

const zakljucavanja = new Map();

function validanUserId(userId) {
    return Number.isSafeInteger(userId) && userId >= 1;
}

function oslobodiLockKorisnika(userId, zadrziId = null) {
    for (const [zakljucaniId, vlasnik] of zakljucavanja.entries()) {
        if (vlasnik === userId && zakljucaniId !== zadrziId) {
            zakljucavanja.delete(zakljucaniId);
        }
    }
}


let redOperacija = Promise.resolve();

function izvrsiSekvencijalno(operacija) {
    const zadatak = redOperacija.then(operacija, operacija);
    redOperacija = zadatak.catch(() => {});
    return zadatak;
}

app.use(express.json());
app.use("/css", express.static(path.join(__dirname, "css")));
app.use("/js", express.static(path.join(__dirname, "js")));

function parsirajId(rawId) {
    if (typeof rawId !== "string" || !/^\d+$/.test(rawId)) {
        return null;
    }

    const id = Number(rawId);
    if (!Number.isSafeInteger(id) || id < 1) {
        return null;
    }

    return id;
}

function validanISODatum(vrijednost) {
    if (typeof vrijednost !== "string") {
        return false;
    }

    const tekst = vrijednost.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(tekst)) {
        return false;
    }

    const [godina, mjesec, dan] = tekst.split("-").map(Number);
    const datum = new Date(godina, mjesec - 1, dan);

    return (
        datum.getFullYear() === godina &&
        datum.getMonth() === mjesec - 1 &&
        datum.getDate() === dan
    );
}

function parsirajKolicinu(vrijednost) {
    if (
        vrijednost === null ||
        vrijednost === undefined ||
        typeof vrijednost === "boolean"
    ) {
        return null;
    }

    if (typeof vrijednost !== "number" && typeof vrijednost !== "string") {
        return null;
    }

    const tekst = String(vrijednost).trim().replace(",", ".");
    if (!/^\d+(\.\d{1,2})?$/.test(tekst)) {
        return null;
    }

    const broj = Number(tekst);
    if (!Number.isFinite(broj) || broj <= 0) {
        return null;
    }

    return broj;
}

function validirajMjerenje(obj) {
    const greske = [];

    if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
        return {
            uspjesno: false,
            greske: [{ polje: "mjerenje", poruka: "Neispravno mjerenje." }],
            podaci: null
        };
    }

    const energent = typeof obj.energent === "string"
        ? obj.energent.trim().toLowerCase()
        : "";

    if (!DOZVOLJENI_ENERGENTI.includes(energent)) {
        greske.push({
            polje: "energent",
            poruka: "Odaberite ispravan energent."
        });
    }

    const kolicina = parsirajKolicinu(obj.kolicina);
    if (kolicina === null) {
        greske.push({
            polje: "kolicina",
            poruka: "Količina mora biti pozitivan broj sa najviše dvije decimale."
        });
    }

    const datumTekst = typeof obj.datum === "string" ? obj.datum.trim() : "";
    const trenutnaGodina = new Date().getFullYear();
    const datumValidan = validanISODatum(datumTekst);
    const godinaDatuma = datumValidan ? Number(datumTekst.slice(0, 4)) : null;

    if (!datumValidan || godinaDatuma !== trenutnaGodina) {
        greske.push({
            polje: "datum",
            poruka: `Datum mora biti validan ISO datum (YYYY-MM-DD) unutar ${trenutnaGodina}. godine.`
        });
    }

    if (typeof obj.incident !== "boolean") {
        greske.push({
            polje: "incident",
            poruka: "Incident mora biti true ili false."
        });
    }

    return {
        uspjesno: greske.length === 0,
        greske,
        podaci: greske.length === 0
            ? { energent, kolicina, datum: datumTekst, incident: obj.incident }
            : null
    };
}

async function ucitajMjerenja() {
    try {
        const sadrzaj = await fs.readFile(DATA_FILE, "utf8");
        const podaci = JSON.parse(sadrzaj);

        if (!Array.isArray(podaci)) {
            throw new Error("Datoteka data/mjerenja.json mora sadržavati niz.");
        }

        return podaci;
    } catch (err) {
        if (err.code === "ENOENT") {
            return [];
        }
        throw err;
    }
}

async function snimiMjerenjaAtomicno(mjerenja) {
    await fs.mkdir(DATA_DIR, { recursive: true });

    const tempPutanja = path.join(DATA_DIR, `mjerenja.${crypto.randomUUID()}.tmp`);
    const sadrzaj = JSON.stringify(mjerenja, null, 2);
    let handle = null;

    try {
        handle = await fs.open(tempPutanja, "w");
        await handle.writeFile(sadrzaj, "utf8");
        await handle.sync();
        await handle.close();
        handle = null;

        await fs.rename(tempPutanja, DATA_FILE);
    } catch (err) {
        if (handle) {
            await handle.close().catch(() => {});
        }
        await fs.unlink(tempPutanja).catch(() => {});
        throw err;
    }
}

app.get("/api/mjerenja", async (req, res) => {
    try {
        const mjerenja = await izvrsiSekvencijalno(() => ucitajMjerenja());

        const energentFilter = typeof req.query.energent === "string"
            ? req.query.energent.trim().toLowerCase()
            : "";
        const odDatumaFilter = typeof req.query.odDatuma === "string"
            ? req.query.odDatuma.trim()
            : "";
        const doDatumaFilter = typeof req.query.doDatuma === "string"
            ? req.query.doDatuma.trim()
            : "";
        const samoIncidenti = req.query.samoIncidenti === "true";

        const filtrirana = mjerenja.filter(m => {
            if (energentFilter !== "" && m.energent !== energentFilter) {
                return false;
            }

            if (validanISODatum(odDatumaFilter) && m.datum < odDatumaFilter) {
                return false;
            }

            if (validanISODatum(doDatumaFilter) && m.datum > doDatumaFilter) {
                return false;
            }

            if (samoIncidenti && m.incident !== true) {
                return false;
            }

            return true;
        });

        return res.status(200).json({ mjerenja: filtrirana });
    } catch (err) {
        console.error(err);
        return res.status(500).json({ message: "Greška prilikom čitanja mjerenja." });
    }
});

app.get("/api/mjerenja/:id", async (req, res) => {
    try {
        const id = parsirajId(req.params.id);
        if (id === null) {
            return res.status(404).json({ message: "Mjerenje ne postoji!" });
        }

        const mjerenja = await izvrsiSekvencijalno(() => ucitajMjerenja());
        const mjerenje = mjerenja.find(m => m.id === id);

        if (!mjerenje) {
            return res.status(404).json({ message: "Mjerenje ne postoji!" });
        }

        return res.status(200).json({ mjerenje });
    } catch (err) {
        console.error(err);
        return res.status(500).json({ message: "Greška prilikom čitanja mjerenja." });
    }
});

app.post("/api/mjerenja", async (req, res) => {
    try {
        const validacija = validirajMjerenje(req.body);
        if (!validacija.uspjesno) {
            return res.status(400).json({ greske: validacija.greske });
        }

        const novoMjerenje = await izvrsiSekvencijalno(async () => {
            const mjerenja = await ucitajMjerenja();
            const maxId = mjerenja.reduce(
                (max, m) => (Number.isInteger(m.id) && m.id > max ? m.id : max),
                0
            );

            const zapis = {
                id: maxId + 1,
                ...validacija.podaci
            };

            mjerenja.push(zapis);
            await snimiMjerenjaAtomicno(mjerenja);

            return zapis;
        });

        return res.status(200).json({
            id: novoMjerenje.id,
            mjerenje: novoMjerenje
        });
    } catch (err) {
        console.error(err);
        return res.status(500).json({ message: "Greška prilikom spremanja mjerenja." });
    }
});

app.put("/api/mjerenja/:id", async (req, res) => {
    try {
        const id = parsirajId(req.params.id);
        if (id === null) {
            return res.status(404).json({ message: "Mjerenje ne postoji!" });
        }

        const tijelo = req.body && typeof req.body === "object" ? req.body : {};
        const { userId, izmjene } = tijelo;

        const rezultat = await izvrsiSekvencijalno(async () => {
            const mjerenja = await ucitajMjerenja();
            const indeks = mjerenja.findIndex(m => m.id === id);

            if (indeks === -1) {
                return {
                    status: 404,
                    tijelo: { message: "Mjerenje ne postoji!" }
                };
            }

            const vlasnik = zakljucavanja.get(id);
            if (!Number.isInteger(userId) || vlasnik === undefined || vlasnik !== userId) {
                return {
                    status: 409,
                    tijelo: { message: "Mjerenje nije zakljucano od strane ovog korisnika!" }
                };
            }

            if (!izmjene || typeof izmjene !== "object" || Array.isArray(izmjene)) {
                return {
                    status: 400,
                    tijelo: {
                        greske: [{ polje: "izmjene", poruka: "Neispravne izmjene." }]
                    }
                };
            }

            const postojece = mjerenja[indeks];
            const kandidat = {
                energent: Object.prototype.hasOwnProperty.call(izmjene, "energent")
                    ? izmjene.energent
                    : postojece.energent,
                kolicina: Object.prototype.hasOwnProperty.call(izmjene, "kolicina")
                    ? izmjene.kolicina
                    : postojece.kolicina,
                datum: Object.prototype.hasOwnProperty.call(izmjene, "datum")
                    ? izmjene.datum
                    : postojece.datum,
                incident: Object.prototype.hasOwnProperty.call(izmjene, "incident")
                    ? izmjene.incident
                    : postojece.incident
            };

            const validacija = validirajMjerenje(kandidat);
            if (!validacija.uspjesno) {
                return {
                    status: 400,
                    tijelo: { greske: validacija.greske }
                };
            }

            mjerenja[indeks] = {
                id: postojece.id,
                ...validacija.podaci
            };

            await snimiMjerenjaAtomicno(mjerenja);
            zakljucavanja.delete(id);

            return {
                status: 200,
                tijelo: { message: "Mjerenje je uspjesno azurirano!" }
            };
        });

        return res.status(rezultat.status).json(rezultat.tijelo);
    } catch (err) {
        console.error(err);
        return res.status(500).json({ message: "Greška prilikom ažuriranja mjerenja." });
    }
});

app.delete("/api/mjerenja/:id", async (req, res) => {
    try {
        const id = parsirajId(req.params.id);
        if (id === null) {
            return res.status(404).json({ message: "Mjerenje ne postoji!" });
        }

        const tijelo = req.body && typeof req.body === "object" ? req.body : {};
        const { userId } = tijelo;

        const rezultat = await izvrsiSekvencijalno(async () => {
            const mjerenja = await ucitajMjerenja();
            const indeks = mjerenja.findIndex(m => m.id === id);

            if (indeks === -1) {
                return {
                    status: 404,
                    tijelo: { message: "Mjerenje ne postoji!" }
                };
            }

            const vlasnik = zakljucavanja.get(id);
            if (!Number.isInteger(userId) || vlasnik === undefined || vlasnik !== userId) {
                return {
                    status: 409,
                    tijelo: { message: "Mjerenje nije zakljucano od strane ovog korisnika!" }
                };
            }

            mjerenja.splice(indeks, 1);
            await snimiMjerenjaAtomicno(mjerenja);
            zakljucavanja.delete(id);

            return {
                status: 200,
                tijelo: { message: "Mjerenje je uspjesno obrisano!" }
            };
        });

        return res.status(rezultat.status).json(rezultat.tijelo);
    } catch (err) {
        console.error(err);
        return res.status(500).json({ message: "Greška prilikom brisanja mjerenja." });
    }
});

app.post("/api/mjerenja/:id/lock", async (req, res) => {
    try {
        const id = parsirajId(req.params.id);
        if (id === null) {
            return res.status(404).json({ message: "Mjerenje ne postoji!" });
        }

        const tijelo = req.body && typeof req.body === "object" ? req.body : {};
        const { userId } = tijelo;

        if (!validanUserId(userId)) {
            return res.status(400).json({
                greske: [{ polje: "userId", poruka: "userId mora biti pozitivan cijeli broj." }]
            });
        }

        const rezultat = await izvrsiSekvencijalno(async () => {
            const mjerenja = await ucitajMjerenja();
            const postoji = mjerenja.some(m => m.id === id);

            if (!postoji) {
                return {
                    status: 404,
                    tijelo: { message: "Mjerenje ne postoji!" }
                };
            }

            const vlasnik = zakljucavanja.get(id);
            if (vlasnik !== undefined && vlasnik !== userId) {
                return {
                    status: 409,
                    tijelo: { message: "Mjerenje je vec zakljucano!" }
                };
            }

            oslobodiLockKorisnika(userId, id);
            zakljucavanja.set(id, userId);

            return {
                status: 200,
                tijelo: { message: "Mjerenje je uspjesno zakljucano!" }
            };
        });

        return res.status(rezultat.status).json(rezultat.tijelo);
    } catch (err) {
        console.error(err);
        return res.status(500).json({ message: "Greška prilikom zaključavanja mjerenja." });
    }
});

app.delete("/api/mjerenja/:id/lock", async (req, res) => {
    try {
        const id = parsirajId(req.params.id);
        if (id === null) {
            return res.status(404).json({ message: "Mjerenje ne postoji!" });
        }

        const tijelo = req.body && typeof req.body === "object" ? req.body : {};
        const { userId } = tijelo;

        if (!validanUserId(userId)) {
            return res.status(400).json({
                greske: [{ polje: "userId", poruka: "userId mora biti pozitivan cijeli broj." }]
            });
        }

        const rezultat = await izvrsiSekvencijalno(async () => {
            const mjerenja = await ucitajMjerenja();
            const postoji = mjerenja.some(m => m.id === id);

            if (!postoji) {
                return {
                    status: 404,
                    tijelo: { message: "Mjerenje ne postoji!" }
                };
            }

            const vlasnik = zakljucavanja.get(id);
            if (vlasnik === undefined || vlasnik !== userId) {
                return {
                    status: 403,
                    tijelo: { message: "Niste vlasnik zakljucavanja!" }
                };
            }

            zakljucavanja.delete(id);

            return {
                status: 200,
                tijelo: { message: "Mjerenje je uspjesno otkljucano!" }
            };
        });

        return res.status(rezultat.status).json(rezultat.tijelo);
    } catch (err) {
        console.error(err);
        return res.status(500).json({ message: "Greška prilikom otključavanja mjerenja." });
    }
});

app.use((err, req, res, next) => {
    if (err instanceof SyntaxError && err.status === 400 && "body" in err) {
        return res.status(400).json({
            greske: [{ polje: "tijelo", poruka: "Neispravan JSON format." }]
        });
    }
    return next(err);
});

app.listen(PORT, () => {
    console.log(`Server pokrenut na http://localhost:${PORT}`);
});

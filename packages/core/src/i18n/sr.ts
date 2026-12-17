import type { Catalog } from './types.js';

const n = (v: unknown) => Number(v);

export const sr: Catalog = {
  findings: {
    'access.server-errors': (p, f) => ({
      title: 'Greške servera (5xx)',
      observed: `Zahteva sa statusom 5xx: ${f.n(n(p.count))} od ukupno ${f.n(n(p.total))} (${f.pct(n(p.share))}).`,
      causes: [
        'Izuzeci u aplikaciji ili fatalne greške',
        'Pozadinski servis (PHP-FPM, aplikativni server, baza podataka) nije dostupan ili je prespor',
        'Dostignuta ograničenja resursa tokom saobraćajnih vrhunaca',
      ],
      checks: [
        'Uporedite putanje ispod sa dnevnikom grešaka za isti vremenski opseg',
        'Proverite da li se greške grupišu u vremenu ili su ravnomerno raspoređene',
        'Pogledajte tačne statusne kodove: 500, 502, 503 i 504 ukazuju na različite slojeve',
      ],
    }),
    'access.failing-paths': (p, f) => ({
      title:
        n(p.paths) === 1 ? 'Putanja koja često vraća grešku' : 'Putanje koje često vraćaju grešku',
      observed: `Broj putanja koje su za najmanje petinu zahteva vratile status 5xx: ${f.n(n(p.paths))} (ukupno grešaka: ${f.n(n(p.count))}). Udeo za svaku putanju naveden je ispod.`,
      causes: [
        'Deo koda koji za neke ulaze baca izuzetak (formular, korak plaćanja, API poziv)',
        'Zavisnost koju koristi samo ovaj endpoint (servis za plaćanje, pretraga, red poruka) ne radi ili ističe vreme',
        'Nedavna izmena koja je zahvatila samo ovu rutu',
      ],
      checks: [
        'Potražite iste putanje u logu grešaka aplikacije ili PHP-a za isti period',
        'Proverite kada su greške počele, na primer opcijom --split u trenutku deploy-a',
        'Sami ponovite zahtev i uporedite slučaj koji ne uspeva sa onim koji uspeva',
      ],
    }),
    'access.server-error-spike': (p, f) => ({
      title: 'Nagli porast grešaka servera',
      observed: `Uočeno je ${f.count(n(p.spikes), { one: 'vremenski prozor', few: 'vremenska prozora', other: 'vremenskih prozora' })} sa naglim porastom grešaka servera, sa vrhuncem od ${f.count(n(p.peak), { one: 'greške', few: 'greške', other: 'grešaka' })} po intervalu od ${f.n(n(p.bucketMinutes))} minuta.`,
      causes: [
        'Puštanje nove verzije u rad ili promena konfiguracije',
        'Ispad servisa od kog aplikacija zavisi',
        'Nagli porast saobraćaja iznad kapaciteta',
      ],
      checks: [
        'Zabeležite šta se promenilo neposredno pre prvog prozora (puštanja u rad, cron poslovi, obnove sertifikata, održavanje kod provajdera)',
        'Otvorite dnevnik grešaka za isti prozor',
        'Uporedite prozor sa satom pre njega',
      ],
    }),
    'access.gateway-errors': (p, f) => ({
      title: 'Greške mrežnog prolaza (502/504)',
      observed: `Odgovora sa statusom 502 Bad Gateway: ${f.n(n(p.s502))}; odgovora sa statusom 504 Gateway Timeout: ${f.n(n(p.s504))}.`,
      causes: [
        'Veb server nije mogao da dođe do pozadinske aplikacije (PHP-FPM, Node, proksi server dalje u lancu)',
        'Pozadinska aplikacija je odgovarala duže od vremenskog ograničenja na proksiju',
        'Pozadinska aplikacija se srušila ili ponovo pokrenula',
      ],
      checks: [
        'Potražite poruke koje sadrže „upstream“ u dnevniku grešaka veb servera',
        'Proverite ograničenja pozadinskih procesa (pm.max_children, broj radnih procesa) i njihova ponovna pokretanja',
        'Uporedite trajanje zahteva za zahvaćene putanje sa vremenskim ograničenjem na proksiju',
      ],
    }),
    'access.service-unavailable': (p, f) => ({
      title: 'Usluga nije dostupna (503)',
      observed: `Odgovora sa statusom 503 Service Unavailable: ${f.n(n(p.count))}.`,
      causes: [
        'Režim održavanja',
        'Zaštita od preopterećenja ili ograničenje učestalosti zahteva koje odgovara statusom 503',
        'Nema ispravnog pozadinskog servisa iza balansera opterećenja',
      ],
      checks: [
        'Proverite da li je aplikacija u tim trenucima bila u režimu održavanja',
        'Potražite pravila za ograničenje učestalosti zahteva koja odgovaraju statusom 503',
        'Uporedite sa dnevnikom grešaka za isti period',
      ],
    }),
    'access.client-closed': (p, f) => ({
      title: 'Klijenti su prekinuli vezu pre odgovora (499)',
      observed: `nginx je kao 499 zabeležio ${f.count(n(p.count), { one: 'zahtev', few: 'zahteva', other: 'zahteva' })} (${f.pct(n(p.share))}): klijent je odustao pre nego što je odgovor poslat.`,
      causes: [
        'Spori odgovori koje klijenti ili proksiji napuštaju',
        'Istek vremena čekanja kod alata za nadzor ili botova',
        'Korisnici koji napuštaju stranicu',
      ],
      checks: [
        'Proverite vreme odziva za zahvaćene putanje',
        'Pogledajte da li se 499 poklapaju sa naglim porastom grešaka 5xx ili sa sporim periodima',
      ],
    }),
    'access.rate-limited': (p, f) => ({
      title: 'Zahtevi ograničeni po učestalosti (429)',
      observed: `Broj zahteva koji su dobili odgovor 429 Too Many Requests: ${f.n(n(p.count))}.`,
      causes: [
        'Ograničenje učestalosti koje radi svoj posao protiv botova ili alata za masovno preuzimanje sadržaja',
        'Ograničenje postavljeno prenisko za legitiman saobraćaj (API, završetak kupovine, botovi)',
      ],
      checks: [
        'Proverite koji klijenti su dobili 429 i da li su legitimni',
        'Pregledajte podešena ograničenja za zahvaćene putanje',
      ],
    }),
    'access.not-found': (p, f) => ({
      title: 'Zahtevi za nepostojećim stranicama (404)',
      observed: `Broj zahteva koji su dobili odgovor 404 Not Found: ${f.n(n(p.count))}. Najtraženije nepostojeće putanje navedene su ispod.`,
      causes: [
        'Neispravni unutrašnji ili spoljni linkovi',
        'Uklonjene ili preimenovane stranice bez preusmerenja',
        'Botovi koji pogađaju adrese',
      ],
      checks: [
        'Za putanje koje uglavnom traže pretraživači potražite stranicu koja vodi na njih',
        'Dodajte preusmerenja za premešteni sadržaj',
        'Zanemarite putanje koje traže samo automatizovani klijenti, osim ako vam nisu važne',
      ],
    }),
    'access.slow-responses': (p, f) => ({
      title: 'Spori odgovori',
      observed: `Od ${f.n(n(p.count))} zahteva sa zabeleženim trajanjem, medijana je ${f.ms(n(p.p50))}, 95. percentil ${f.ms(n(p.p95))}, a 99. percentil ${f.ms(n(p.p99))}.`,
      causes: [
        'Spori upiti ka bazi podataka ili pozivi ka spoljnim API-jima',
        'Nedovoljno pozadinskih radnih procesa, pa zahtevi čekaju u redu',
        'Veliki odgovori ili spori klijenti (trajanje uključuje slanje odgovora)',
      ],
      checks: [
        'Počnite od najsporijih putanja ispod',
        'Ako se beleže oba, uporedite vreme odziva pozadinskog servisa (upstream) sa ukupnim vremenom',
        'Proverite da li je sporost stalna ili vezana za određene periode',
      ],
    }),
    'access.sensitive-file-exposed': (p, f) => ({
      title: 'Zahtevi za osetljivim datotekama vratili su uspešan odgovor',
      observed: `Broj putanja koje se često koriste za curenje tajni (na primer /.env ili /.git/config), a odgovorile su statusom 2xx, iznosi ${f.n(n(p.paths))}.`,
      causes: [
        'Datoteka postoji i javno je čitljiva',
        'Sajt vraća 200 za svaku putanju (stranica koja prihvata sve putanje ili jednostranična aplikacija), pa ništa zapravo nije procurelo',
      ],
      checks: [
        'Sami zatražite svaku putanju i pogledajte odgovor',
        'Ako se vraća stvaran sadržaj, blokirajte pristup, a zatim promenite sve pristupne podatke koji su se nalazili u datoteci',
        'Proverite u dnevniku pristupa da li su istu putanju preuzeli i drugi klijenti',
      ],
    }),
    'access.probing': (p, f) => ({
      title: 'Automatizovano ispitivanje ranjivosti',
      observed: `Na putanje koje skeneri probaju na svakom sajtu (/wp-login.php, /.env, /phpmyadmin i slično) usmereno je ${f.count(n(p.count), { one: 'zahtev', few: 'zahteva', other: 'zahteva' })} (${f.pct(n(p.share))}).`,
      causes: ['Uobičajeno skeniranje celog interneta; retko je usmereno na konkretan sajt'],
      checks: [
        'Pobrinite se da ove putanje vraćaju 404 ili 403, osim ako je odgovarajući softver instaliran',
        'Održavajte instalirani softver ažurnim',
      ],
    }),
    'access.dominant-client': (p, f) => ({
      title: 'Jedna adresa klijenta dominira saobraćajem',
      observed: `Jedna adresa klijenta poslala je ${f.count(n(p.count), { one: 'zahtev', few: 'zahteva', other: 'zahteva' })} (${f.pct(n(p.share))} svih zahteva).`,
      causes: [
        'Učestali upiti nekog bota, alata za nadzor ili integracije',
        'Proksi, CDN ili balanser opterećenja ispred servera (tada dnevnik beleži njegovu adresu umesto adresa posetilaca)',
        'Masovno preuzimanje sadržaja ili zloupotreba',
      ],
      checks: [
        'Pogledajte User-Agent zaglavlje te adrese',
        'Ako je ispred servera proksi ili CDN, umesto toga beležite stvarnu adresu klijenta (na primer nginx real_ip ili Apache mod_remoteip)',
      ],
    }),
    'access.crawler-mismatch': (p, f) => ({
      title: 'Imena botova korišćena sa neočekivanih adresa',
      observed: `Broj zahteva koji su koristili User-Agent bota čiji operater objavljuje svoje adrese, a stigli su sa adresa van tih objavljenih opsega, iznosi ${f.n(n(p.count))}.`,
      causes: [
        'Alati za masovno preuzimanje sadržaja ili skeneri koji se predstavljaju kao pretraživački servis',
        'Zastareo skup IP opsega (datum proverite u izveštaju)',
      ],
      checks: [
        'Ne pravite izuzetke samo na osnovu User-Agent zaglavlja',
        'Osvežite skupove IP opsega ako su stari',
        'Ako je ovog saobraćaja mnogo, ograničite učestalost zahteva po adresi',
      ],
    }),
    'access.crawler-errors': (p, f) => ({
      title: 'Pretraživački botovi dobijaju greške',
      observed: `Broj pretraživačkih botova koji su dobili visok udeo odgovora 4xx ili 5xx iznosi ${f.n(n(p.crawlers))}.`,
      causes: [
        'Greške servera tokom poseta botova',
        'Zastarele adrese u mapama sajta ili unutrašnjim linkovima',
        'Pravila zaštitnog zida ili ograničenja učestalosti koja blokiraju botove',
      ],
      checks: [
        'Pregledajte ispod neuspele putanje po botu',
        'Proverite da bezbednosna pravila ne blokiraju proverene botove',
        'Ovo prikazuje samo pristup botova; ne govori ništa o pozicijama u pretrazi ni o vidljivosti',
      ],
    }),
    'access.robots-server-error': (p, f) => ({
      title: 'robots.txt je vratio greške servera',
      observed: `Broj zahteva za /robots.txt sa statusom 5xx ili 429: ${f.n(n(p.count))} od ukupno ${f.n(n(p.requests))}.`,
      causes: [
        'Aplikacija obrađuje /robots.txt i pri tome je otkazala',
        'Ograničenje učestalosti zahteva ili zaštitni zid odgovara botovima statusom 429/5xx',
      ],
      checks: [
        'Google u dokumentaciji navodi da u prvih 12 sati prestaje da obilazi sajt kada robots.txt vrati 5xx ili 429, a nakon toga može da se osloni na keširanu kopiju',
        'Ako je moguće, isporučujte robots.txt kao statičku datoteku',
        'Sami zatražite /robots.txt i proverite da li vraća 200 ili 404',
      ],
    }),
    'access.sitemap-errors': (p, f) => ({
      title: 'Zahtevi za mapu sajta nisu uspeli',
      observed: `Broj zahteva za mapu sajta sa statusom 4xx ili 5xx: ${f.n(n(p.count))} od ukupno ${f.n(n(p.requests))}.`,
      causes: [
        'Adresa mape sajta, navedena u robots.txt ili u alatima pretraživačkih servisa, koja više ne postoji',
        'Generisanje mape sajta ne uspeva',
      ],
      checks: [
        'Sami otvorite adrese mape sajta',
        'Uporedite ih sa lokacijom mape sajta objavljenom u robots.txt',
      ],
    }),
    'access.malformed-requests': (p, f) => ({
      title: 'Zahtevi koji nisu HTTP',
      observed: `Broj zabeleženih zahteva čiji red zahteva nije HTTP zahtev: ${f.n(n(p.count))} (${f.pct(n(p.share))}).`,
      causes: ['TLS veze poslate na port za običan HTTP', 'Skeneri portova i neispravni klijenti'],
      checks: [
        'Obično je bezopasno; proverite konfiguraciju portova ako su pogođeni stvarni korisnici',
      ],
    }),
    'access.redirect-heavy': (p, f) => ({
      title: 'Mnogo preusmerenja',
      observed: `Broj odgovora koji su preusmerenja: ${f.n(n(p.count))} (${f.pct(n(p.share))}).`,
      causes: [
        'Pravila za prelazak sa HTTP na HTTPS, na www ili za završnu kosu crtu koja se aktiviraju zbog linkova sa starim oblikom adrese',
        'Lanci preusmerenja posle migracija',
      ],
      checks: [
        'Ažurirajte unutrašnje linkove na konačne adrese',
        'Pobrinite se da svako preusmerenje vodi do odredišta u jednom koraku',
      ],
    }),
    'access.window-new-error-paths': (p, f) => ({
      title: `Putanje koje su počele da vraćaju greške u prozoru „${p.labelB}”`,
      observed: `Broj putanja koje su vratile serverske greške u prozoru „${p.labelB}” (ukupno grešaka: ${f.n(n(p.count))}), a nijednu u prozoru „${p.labelA}”: ${f.n(n(p.paths))}.`,
      causes: [
        'Promena napravljena između dva prozora (deploy, konfiguracija, nadogradnja zavisnosti) koja utiče na ove rute',
        'Zavisnost koju ove rute koriste postala je nedostupna u tom trenutku',
      ],
      checks: [
        'Navedite šta se promenilo između prozora i šta od toga ove rute koriste',
        'Pronađite odgovarajuće zapise u logu grešaka posle trenutka podele',
        'Ako promena može bezbedno da se vrati, proverite da li greške prestaju',
      ],
    }),
    'access.window-error-increase': (p, f) => ({
      title: 'Greške servera su porasle između upoređenih vremenskih prozora',
      observed: `Udeo odgovora 5xx porastao je sa ${f.pct(n(p.a))} u „${p.labelA}“ na ${f.pct(n(p.b))} u „${p.labelB}“.`,
      causes: ['Promena između dva vremenska prozora (puštanje u rad, konfiguracija, zavisnost)'],
      checks: [
        'Počnite od putanja koje su vraćale greške samo u drugom prozoru',
        'Navedite šta se promenilo na granici između prozora',
      ],
    }),
    'errors.spike': (p, f) => ({
      title: 'Nagli porast grešaka',
      observed: `Uočeno je ${f.count(n(p.incidents), { one: 'vremenski prozor', few: 'vremenska prozora', other: 'vremenskih prozora' })} sa naglim porastom zapisa o greškama, do ${f.count(n(p.peak), { one: 'greške', few: 'greške', other: 'grešaka' })} u jednom prozoru.`,
      causes: [
        'Puštanje nove verzije u rad ili promena konfiguracije',
        'Nedostupnost servisa od kog aplikacija zavisi',
        'Saobraćajni vrhunac',
      ],
      checks: [
        'Pogledajte grupe navedene za svaki prozor',
        'Povežite prozore sa puštanjima u rad, cron poslovima i obaveštenjima provajdera',
      ],
    }),
    'errors.frequent': (p, f) => ({
      title: 'Najčešće greške',
      observed: `Ispod je prikazano ${f.count(n(p.groups), { one: 'grupa grešaka', few: 'grupe grešaka', other: 'grupa grešaka' })}, ukupno ${f.count(n(p.count), { one: 'zapis', few: 'zapisa', other: 'zapisa' })}. Nijedan dokumentovani obrazac ne odgovara ovim greškama, pa se ne predlaže nijedan uzrok.`,
      checks: [
        'Pročitajte primere zapisa',
        'Pronađite kod u prikazanoj datoteci, na prikazanoj liniji',
      ],
    }),
    'errors.new-in-window': (p, f) => ({
      title: 'Greške koje su se pojavile tek u kasnijem prozoru',
      observed: `Broj grupa grešaka koje su se pojavile u „${p.labelB}“, a nisu u „${p.labelA}“, iznosi ${f.n(n(p.groups))}.`,
      causes: ['Promena uvedena između dva prozora'],
      checks: [
        'Uporedite ove poruke sa onim što se promenilo: kod, konfiguracija, verzije PHP-a ili paketa',
      ],
    }),
    'har.failed-requests': (p, f) => ({
      title: 'Neuspeli zahtevi',
      observed: `Broj neuspelih zahteva: ${f.n(n(p.count))}; sa statusom 5xx: ${f.n(n(p.serverErrors))}, sa statusom 4xx: ${f.n(n(p.clientErrors))}, bez odgovora: ${f.n(n(p.noResponse))}.`,
      causes: [
        'Greške servera ili aplikacije (5xx)',
        'Resursi koji nedostaju ili odbijen pristup (4xx)',
        'Zahtevi bez odgovora su otkazani, blokirani ili nisu uspeli na mrežnom nivou; HAR ne beleži razlog',
      ],
      checks: [
        'Otvorite svaku neuspelu adresu sa spiska',
        'Za zahteve bez odgovora razlog potražite u konzoli pretraživača',
      ],
    }),
    'har.blocked-by-client': (p, f) => ({
      title: 'Zahtevi koje je blokirao pretraživač ili dodatak',
      observed: `Broj zahteva blokiranih na strani klijenta (net::ERR_BLOCKED_BY_CLIENT): ${f.n(n(p.count))}.`,
      causes: ['Blokator reklama ili praćenja u pretraživaču u kom je HAR snimljen'],
      checks: ['Ponovite snimanje bez dodataka ako su ovi zahtevi važni'],
    }),
    'har.slow-server-response': (p, f) => ({
      title: 'Spor odgovor servera (vreme do prvog bajta)',
      observed: `Broj zahteva koji su na prvi bajt čekali najmanje 600 ms iznosi ${f.n(n(p.count))}; najduže čekanje bilo je ${f.ms(n(p.maxWait))}.`,
      causes: [
        'Spor kod aplikacije, spori upiti ka bazi ili pozivi ka spoljnim servisima',
        'Preopterećen server ili prazan keš',
      ],
      checks: [
        'Ponovo izmerite istu adresu da vidite da li je rezultat dosledan',
        'Proverite dnevnike servera i merenja vremena u aplikaciji za ove adrese',
      ],
    }),
    'har.slow-requests': (p, f) => ({
      title: 'Zahtevi koji traju duže od jedne sekunde',
      observed: `Broj zahteva koji su trajali najmanje jednu sekundu: ${f.n(n(p.count))}. Za svaki je prikazana faza koja je trajala najduže.`,
      causes: [
        'Velika preuzimanja (receive)',
        'Uspostavljanje veze (dns, connect, ssl)',
        'Čekanje u redu u pretraživaču (blocked)',
      ],
      checks: ['Prema dominantnoj fazi odlučite gde da tražite: mreža, server ili pretraživač'],
    }),
    'har.redirect-chain': (p, f) => ({
      title: 'Lanac preusmerenja',
      observed: `Zahtev je prošao kroz ${f.count(n(p.hops), { one: 'preusmerenje', few: 'preusmerenja', other: 'preusmerenja' })} pre nego što je stigao do odredišta (ukupno ${f.ms(n(p.totalMs))}).`,
      causes: [
        'Pravila za HTTP u HTTPS, za host ili za završnu kosu crtu koja se primenjuju jedno za drugim',
      ],
      checks: [
        'Vodite linkove direktno na konačnu adresu',
        'Objedinite pravila preusmerenja tako da se svaka adresa preusmerava samo jednom',
      ],
    }),
    'har.duplicate-requests': (p, f) => ({
      title: 'Ponovljena preuzimanja iste adrese',
      observed: `Broj adresa preuzetih više puta bez posluživanja iz keša: ${f.n(n(p.urls))} (ukupno ${f.count(n(p.requests), { one: 'zahtev', few: 'zahteva', other: 'zahteva' })}).`,
      causes: [
        'Periodično slanje upita (polling)',
        'Nedostaju zaglavlja za keširanje',
        'Stranica dvaput uključuje isti resurs',
      ],
      checks: [
        'Proverite da li je ponavljanje namerno',
        'Dodajte zaglavlja za keširanje statičkim resursima',
      ],
    }),
    'har.uncompressed-text': (p, f) => ({
      title: 'Tekstualni odgovori poslati bez kompresije',
      observed: `Bez zaglavlja Content-Encoding poslato je ${f.count(n(p.count), { one: 'tekstualni odgovor', few: 'tekstualna odgovora', other: 'tekstualnih odgovora' })} (ukupno ${f.bytes(n(p.bytes))}).`,
      causes: [
        'Kompresija je isključena na serveru ili za ove tipove sadržaja',
        'Proksi koji uklanja kompresiju',
      ],
      checks: ['Uključite gzip ili Brotli za tekst, JSON, JavaScript, CSS i SVG'],
    }),
    'har.no-cache-validators': (p, f) => ({
      title: 'Statički resursi bez zaglavlja za keširanje',
      observed: `Zabeleženo je ${f.count(n(p.count), { one: 'statički resurs', few: 'statička resursa', other: 'statičkih resursa' })} bez zaglavlja Cache-Control, Expires, ETag ili Last-Modified.`,
      checks: [
        'Dodajte Cache-Control (dug rok važenja za datoteke sa verzijom u imenu) ili validatore, da bi ih ponovne posete mogle ponovo koristiti',
      ],
    }),
    'har.large-assets': (p, f) => ({
      title: 'Veliki resursi',
      observed: `Broj resursa većih od 500 KB: ${f.n(n(p.count))} (ukupno ${f.bytes(n(p.bytes))}).`,
      checks: [
        'Smanjite dimenzije slika i ponovo ih kompresujte; razmotrite savremene formate',
        'Podelite ili skratite velike skripte',
      ],
    }),
    'har.mixed-content': (p, f) => ({
      title: 'Nezaštićeni zahtevi sa zaštićene stranice',
      observed: `Preko običnog HTTP-a sa HTTPS stranice zatraženo je ${f.count(n(p.count), { one: 'resurs', few: 'resursa', other: 'resursa' })}.`,
      causes: ['Fiksno upisane http:// adrese u sadržaju ili šablonima'],
      checks: [
        'Promenite ove adrese u https://; pretraživači takve zahteve blokiraju ili automatski prebacuju na HTTPS',
      ],
    }),
    'har.cors-preflight-failed': (p, f) => ({
      title: 'CORS preflight provera nije uspela',
      observed: `Broj preflight (OPTIONS) zahteva koji nisu dobili uspešan odgovor: ${f.n(n(p.count))}.`,
      causes: [
        'Server ne obrađuje OPTIONS za tu rutu',
        'Autentifikacija ili zaštitni zid odbacuju OPTIONS zahteve',
      ],
      checks: [
        'Podesite da krajnja tačka na OPTIONS odgovara statusom 2xx i zaglavljima Access-Control-Allow-*',
        'Proverite da za sam preflight nije potrebna autentifikacija',
      ],
    }),
    'har.cors-origin-mismatch': (p, f) => ({
      title: 'CORS: origin se ne poklapa',
      observed: `Broj odgovora koji dozvoljavaju drugi origin od onog koji je poslao zahtev iznosi ${f.n(n(p.count))}.`,
      causes: [
        'Fiksno upisana vrednost zaglavlja Access-Control-Allow-Origin',
        'Keširan odgovor za drugi origin bez Vary: Origin',
      ],
      checks: ['Vratite origin onoga ko šalje zahtev kada je dozvoljen, i dodajte Vary: Origin'],
    }),
    'har.cors-wildcard-credentials': (p, f) => ({
      title: 'CORS džoker (*) u kombinaciji sa kredencijalima',
      observed: `Broj odgovora koji kombinuju Access-Control-Allow-Origin: * sa Access-Control-Allow-Credentials: true iznosi ${f.n(n(p.count))}. Pretraživači ovo odbijaju za zahteve sa kredencijalima.`,
      checks: ['Umesto * vratite konkretan origin'],
    }),
    'har.cors-header-missing': (p, f) => ({
      title: 'Odgovori na cross-origin zahteve bez CORS zaglavlja',
      observed: `Broj cross-origin zahteva koji su poslali zaglavlje Origin, a nisu dobili Access-Control-Allow-Origin, iznosi ${f.n(n(p.count))}. Ako skripte na stranici čitaju ove odgovore, pretraživač ih blokira.`,
      checks: [
        'Pre bilo kakve izmene pogledajte poruke o CORS-u u konzoli pretraživača; ovim zahtevima CORS možda nije ni potreban',
      ],
    }),
    'har.queueing': (p, f) => ({
      title: 'Zahtevi koji čekaju u redu u pretraživaču',
      observed: `Broj zahteva koji su pre slanja proveli blokirani najmanje 300 ms iznosi ${f.n(n(p.count))}.`,
      causes: ['Ograničenje broja veza po hostu kod HTTP/1.1', 'Previše istovremenih zahteva'],
      checks: [
        'Uključite HTTP/2 ili HTTP/3 na serveru',
        'Smanjite broj zahteva tokom učitavanja stranice',
      ],
    }),
    'har.http1-many-requests': (p, f) => ({
      title: 'Mnogo zahteva preko HTTP/1.1',
      observed: `Broj hostova koji su opslužili najmanje 20 zahteva preko HTTP/1.x iznosi ${f.n(n(p.hosts))}. Preko HTTP/1.x pretraživači po hostu otvaraju samo nekoliko veza.`,
      checks: ['Uključite HTTP/2 na tim hostovima'],
    }),
    'correlation.errors-during-spike': (p, f) => ({
      title: 'Greške zabeležene tokom naglog porasta grešaka servera',
      observed: `Između ${p.from} i ${p.to} broj grešaka servera u dnevniku pristupa iznosi ${f.n(n(p.requests))}, a broj zapisa o greškama u dnevniku grešaka ${f.n(n(p.errors))}.`,
      checks: [
        'Preklapanje tretirajte kao trag, a ne kao dokaz: potvrdite ga upoređivanjem putanja zahteva i vremena',
      ],
    }),
  },

  rules: {
    'php.memory-exhausted': (p, f) => ({
      title: `Dostignuto ograničenje memorije za PHP${p.limitBytes ? ` (${f.bytes(n(p.limitBytes))})` : ''}`,
      causes: [
        'Zahtev obrađuje više podataka nego što se očekuje (veliki izvozi, slike, neograničeni upiti)',
        'Curenje memorije u petlji ili dodatku',
        'memory_limit je podešen prenisko za aplikaciju',
      ],
      checks: [
        'Pronađite zahtev koji ga izaziva i kod u prijavljenoj datoteci i liniji',
        'Povećajte memory_limit tek kada potvrdite da je potrošnja opravdana',
      ],
    }),
    'php.max-execution-time': (p, f) => ({
      title: `PHP skripta je premašila vremensko ograničenje${p.seconds ? ` (${f.n(n(p.seconds))} s)` : ''}`,
      causes: [
        'Spori pozivi ka spoljnim servisima ili spori upiti ka bazi podataka',
        'Dugotrajan posao obavljan tokom veb zahteva',
      ],
      checks: [
        'Profilišite zahtev',
        'Dugotrajan posao prebacite u red poslova ili pozadinski zadatak',
      ],
    }),
    'php.undefined-function': (p) => ({
      title: `Poziv nedefinisane PHP funkcije${p.name ? ` (${p.name})` : ''}`,
      causes: [
        'PHP ekstenzija koja nije instalirana ili uključena',
        'Kod pisan za stariju verziju PHP-a (na primer mysql_* funkcije uklonjene u PHP-u 7)',
        'Nedostajući include ili slovna greška',
      ],
      checks: [
        'Uporedite verziju PHP-a i uključene ekstenzije sa onim što aplikacija zahteva',
        'Proverite da li funkcija postoji u trenutnoj verziji PHP-a',
      ],
    }),
    'php.class-not-found': (p) => ({
      title: `Klasa nije pronađena${p.name ? ` (${p.name})` : ''}`,
      causes: [
        'Zavisnosti nisu instalirane ili je vendor/ nepotpun posle puštanja u rad',
        'Zastareo autoloader',
        'Različita veličina slova u imenima datoteka na sistemu datoteka koji razlikuje velika i mala slova',
      ],
      checks: [
        'Pokrenite composer install i ponovo generišite autoloader',
        'Proverite da li su pri puštanju u rad kopirane sve datoteke',
      ],
    }),
    'php.parse-error': () => ({
      title: 'PHP sintaksna (parse) greška',
      causes: [
        'Kod koristi sintaksu koju instalirana verzija PHP-a ne podržava',
        'Delimično otpremljena ili izmenjena datoteka',
      ],
      checks: [
        'Proverite prijavljenu datoteku i liniju',
        'Uporedite potrebnu i instaliranu verziju PHP-a',
      ],
    }),
    'php.type-error': () => ({
      title: 'PHP greška tipa',
      causes: [
        'Strože provere tipova posle nadogradnje PHP-a (naročito 8.x)',
        'Neočekivan ulaz, na primer null tamo gde se pretpostavljala vrednost',
      ],
      checks: [
        'Pogledajte prijavljenu funkciju i argument',
        'Proverite da li je greška počela posle nadogradnje PHP-a ili neke zavisnosti',
      ],
    }),
    'php.headers-sent': () => ({
      title: 'Zaglavlja su već poslata',
      causes: [
        'Izlaz (razmak, BOM oznaka, echo ili upozorenje) pre poziva header() ili setcookie()',
      ],
      checks: ['Pogledajte datoteku i liniju koje poruka navodi kao početak izlaza'],
    }),
    'php.session': () => ({
      title: 'PHP sesija nije mogla da se pokrene ili sačuva',
      causes: [
        'Direktorijum za sesije ne postoji ili u njega nije moguće upisivati',
        'Disk je pun',
      ],
      checks: ['Proverite dozvole za session.save_path i slobodan prostor na disku'],
    }),
    'php.open-permission': () => ({
      title: 'PHP nije mogao da otvori datoteku: pristup odbijen',
      causes: [
        'Promenjen je vlasnik ili dozvole datoteke, često posle puštanja u rad ili vraćanja iz rezervne kopije',
        'PHP proces radi pod drugim korisnikom od očekivanog',
      ],
      checks: ['Proverite vlasnika i dozvole putanje navedene u poruci'],
    }),
    'php.open-missing': () => ({
      title: 'PHP nije mogao da otvori datoteku: nije pronađena',
      causes: [
        'Putanja za include ili datoteka nedostaje posle puštanja u rad',
        'Pogrešna relativna putanja',
      ],
      checks: ['Proverite da li datoteka navedena u poruci postoji na serveru'],
    }),
    'php.undefined-value': () => ({
      title: 'Nedefinisana promenljiva, ključ niza ili svojstvo',
      causes: ['Kod pretpostavlja ulaz koji nije uvek prisutan'],
      checks: [
        'Obično je u pitanju upozorenje, a ne otkaz; ispravite ga ako prikriva logičku grešku',
      ],
    }),
    'php-fpm.max-children': (p, f) => ({
      title: `PHP-FPM pool je dostigao ograničenje broja procesa${p.maxChildren ? ` (${f.n(n(p.maxChildren))})` : ''}`,
      causes: [
        'Više istovremenih zahteva nego PHP-FPM radnih procesa',
        'Spori zahtevi koji drže radne procese zauzetim',
      ],
      checks: [
        'Pre povećanja pm.max_children utvrdite zašto su zahtevi spori',
        'Proverite da server ima dovoljno memorije za više radnih procesa',
      ],
    }),
    'php-fpm.segfault': () => ({
      title: 'PHP-FPM radni proces se srušio (segmentation fault)',
      causes: [
        'Neispravna PHP ekstenzija (opcache, xdebug, biblioteke za rad sa slikama)',
        'Nekompatibilna ekstenzija posle nadogradnje',
      ],
      checks: [
        'Zabeležite koji se zahtevi izvršavaju kada radni procesi padnu',
        'Isključujte nedavno dodate ili ažurirane ekstenzije jednu po jednu',
      ],
    }),
    'php-fpm.request-timeout': () => ({
      title: 'PHP-FPM je prekinuo zahtev koji je trajao predugo',
      causes: ['Spor zahtev je dostigao request_terminate_timeout'],
      checks: [
        'Pronađite spor skript; dnevnik sporih zahteva (slowlog) PHP-FPM-a može da pokaže gde je zastao',
      ],
    }),
    'php-fpm.slow': () => ({
      title: 'Spor zahtev u PHP-FPM-u',
      causes: ['Zahtev je premašio request_slowlog_timeout'],
      checks: [
        'Pročitajte stek poziva iz dnevnika sporih zahteva da biste videli koja se funkcija izvršavala',
      ],
    }),
    'db.access-denied': () => ({
      title: 'Baza podataka je odbila pristupne podatke',
      causes: [
        'Pogrešno korisničko ime, lozinka ili host u konfiguraciji aplikacije',
        'Pristupni podaci su promenjeni ili su korisniku oduzete privilegije',
      ],
      checks: [
        'Uporedite konfiguraciju sa korisnikom baze i hostovima sa kojih sme da se povezuje',
      ],
    }),
    'db.too-many-connections': () => ({
      title: 'Dostignuto ograničenje broja veza sa bazom podataka',
      causes: [
        'Više radnih procesa aplikacije nego dozvoljenih veza',
        'Veze se ne zatvaraju ili ih drže spori upiti',
      ],
      checks: [
        'Uporedite max_connections sa brojem radnih procesa koji se povezuju',
        'Potražite dugotrajne upite',
      ],
    }),
    'db.connection-refused': () => ({
      title: 'Povezivanje sa bazom podataka nije uspelo',
      causes: [
        'Server baze je zaustavljen ili se ponovo pokreće',
        'Pogrešan host, port ili putanja do soketa',
        'Zaštitni zid blokira vezu',
      ],
      checks: ['Proverite da li baza radi', 'Uporedite podešeni host i port sa serverom'],
    }),
    'db.gone-away': () => ({
      title: 'Veza sa bazom podataka je izgubljena',
      causes: [
        'Baza je ponovo pokrenuta ili je prekinula vezu',
        'Vremenska ograničenja neaktivnosti kraća nego što aplikacija očekuje',
        'Upit veći od max_allowed_packet',
      ],
      checks: [
        'Proverite da li dnevnik baze beleži ponovna pokretanja u isto vreme',
        'Uporedite wait_timeout sa tim koliko dugo aplikacija drži veze',
      ],
    }),
    'db.deadlock': () => ({
      title: 'Međusobna blokada u bazi podataka (deadlock)',
      causes: ['Transakcije zaključavaju redove različitim redosledom'],
      checks: [
        'Pronađite upite koji su u sukobu u izveštaju baze o deadlock-u',
        'U aplikaciji ponovite transakciju',
      ],
    }),
    'db.lock-timeout': () => ({
      title: 'Istek vremena čekanja na zaključavanje u bazi podataka',
      causes: ['Duga transakcija drži zaključavanja'],
      checks: ['Potražite dugotrajne transakcije u isto vreme'],
    }),
    'db.missing-table': () => ({
      title: 'Tabela u bazi podataka ne postoji',
      causes: ['Migracije nisu pokrenute posle puštanja u rad', 'Izabrana je pogrešna baza'],
      checks: ['Uporedite šemu sa onim što kod očekuje; pokrenite neizvršene migracije'],
    }),
    'db.missing-column': () => ({
      title: 'Kolona u bazi podataka ne postoji',
      causes: ['Kod je pušten u rad pre svoje migracije'],
      checks: ['Pokrenite neizvršene migracije; uporedite šemu sa verzijom koda'],
    }),
    'nginx.upstream-timeout': () => ({
      title: 'nginx je čekao pozadinski servis i isteklo je vreme',
      causes: [
        'Pozadinski servis (PHP-FPM, aplikativni server) je odgovarao duže od ograničenja čitanja (read timeout) na proksiju ili FastCGI-ju',
        'Svi pozadinski radni procesi su zauzeti',
      ],
      checks: [
        'Pronađite šta je zajedničko sporim zahtevima',
        'Proverite zasićenost pozadinskih radnih procesa u isto vreme',
      ],
    }),
    'nginx.upstream-unavailable': () => ({
      title: 'Soket pozadinskog servisa odbija nove veze (red je pun)',
      causes: ['Red za slušanje (listen queue) PHP-FPM-a je pun jer su svi radni procesi zauzeti'],
      checks: ['Potražite spore zahteve i PHP-FPM upozorenja o max_children u isto vreme'],
    }),
    'nginx.upstream-socket-missing': () => ({
      title: 'Soket pozadinskog servisa ne postoji',
      causes: [
        'PHP-FPM ili aplikacija ne radi',
        'Putanja do soketa u nginx-u razlikuje se od konfiguracije pozadinskog servisa (na primer posle promene verzije PHP-a)',
      ],
      checks: ['Proverite da li pozadinski servis radi i uporedite putanje do soketa'],
    }),
    'nginx.upstream-refused': () => ({
      title: 'Pozadinski servis je odbio vezu',
      causes: [
        'Pozadinski servis je zaustavljen ili se ponovo pokreće',
        'Pogrešna upstream adresa ili port',
      ],
      checks: ['Proverite status pozadinskog servisa i upstream adresu u nginx-u'],
    }),
    'nginx.upstream-closed': () => ({
      title: 'Pozadinski servis je prerano zatvorio vezu',
      causes: [
        'Proces pozadinskog servisa se srušio ili je prekinut dok je obrađivao zahtev',
        'Vremenska ograničenja na strani pozadinskog servisa',
      ],
      checks: [
        'Proverite dnevnike pozadinskog servisa za rušenja ili prekinute zahteve u isto vreme',
      ],
    }),
    'nginx.upstream-reset': () => ({
      title: 'Pozadinski servis je resetovao vezu',
      causes: ['Pozadinski servis se srušio ili ponovo pokrenuo usred obrade zahteva'],
      checks: ['Proverite ponovna pokretanja i rušenja pozadinskog servisa u isto vreme'],
    }),
    'nginx.no-live-upstreams': () => ({
      title: 'Nema ispravnih pozadinskih servisa',
      causes: ['Svi serveri u upstream grupi označeni su kao neispravni'],
      checks: [
        'Pogledajte greške neposredno pre ove poruke da biste videli zašto su pozadinski servisi otkazali',
      ],
    }),
    'nginx.body-too-large': (p, f) => ({
      title: `Otpremanje veće nego što nginx dozvoljava${p.bytes ? ` (${f.bytes(n(p.bytes))})` : ''}`,
      causes: ['client_max_body_size je manji od datoteka koje korisnici otpremaju'],
      checks: [
        'Povećajte client_max_body_size tamo gde se očekuje otpremanje, zajedno sa PHP ograničenjima za otpremanje',
      ],
    }),
    'nginx.header-too-big': () => ({
      title: 'Zaglavlja odgovora pozadinskog servisa su prevelika za nginx bafere',
      causes: ['Veliki kolačići ili mnogo zaglavlja iz aplikacije'],
      checks: ['Povećajte fastcgi_buffer_size / proxy_buffer_size ili smanjite veličinu kolačića'],
    }),
    'nginx.primary-script-unknown': () => ({
      title: 'PHP-FPM nije mogao da pronađe skriptu',
      causes: [
        'SCRIPT_FILENAME ili root pokazuju na pogrešan direktorijum',
        'PHP-FPM ne može da pročita koreni direktorijum sajta (document root)',
      ],
      checks: [
        'Uporedite root i SCRIPT_FILENAME u nginx-u sa lokacijom datoteke i dozvolama PHP-FPM-a',
      ],
    }),
    'nginx.rate-limited': () => ({
      title: 'nginx je primenio ograničenje učestalosti zahteva',
      causes: ['Pravila limit_req ili limit_conn primenjena su na ove klijente'],
      checks: ['Proverite da li su ograničeni klijenti legitimni'],
    }),
    'nginx.worker-connections': () => ({
      title: 'nginx je ostao bez slobodnih veza (worker connections)',
      causes: [
        'worker_connections je premalo za saobraćaj, ili spori pozadinski servisi drže veze',
      ],
      checks: [
        'Povećajte worker_connections (i ograničenje otvorenih datoteka) pošto proverite vreme odziva pozadinskog servisa',
      ],
    }),
    'nginx.directory-forbidden': () => ({
      title: 'Prikaz sadržaja direktorijuma je zabranjen',
      causes: ['Zatražen je direktorijum bez indeksne datoteke'],
      checks: ['Obično je bezopasno; proverite putanje ako su pogođene stvarne stranice'],
    }),
    'nginx.file-missing': () => ({
      title: 'Tražena datoteka nije pronađena',
      causes: ['Neispravni linkovi, uklonjene datoteke ili botovi koji pogađaju putanje'],
      checks: ['Pogledajte putanje; zanemarite šum od skenera'],
    }),
    'nginx.ssl-handshake': () => ({
      title: 'Neuspela TLS rukovanja (handshake)',
      causes: ['Stari ili neispravni klijenti i skeneri'],
      checks: [
        'Obično je šum; istražujte samo ako stvarni korisnici prijavljuju greške pri povezivanju',
      ],
    }),
    'apache.redirect-loop': () => ({
      title: 'Apache: unutrašnja petlja preusmerenja',
      causes: [
        'Pravila za prepisivanje adresa (rewrite, često u .htaccess) koja se stalno poklapaju sa sopstvenim rezultatom',
      ],
      checks: ['Pregledajte uslove RewriteRule i RewriteCond za zahvaćenu putanju'],
    }),
    'apache.max-request-workers': () => ({
      title: 'Apache je dostigao MaxRequestWorkers',
      causes: [
        'Više istovremenih zahteva nego Apache radnih procesa',
        'Spori zahtevi zauzimaju radne procese',
      ],
      checks: ['Pre povećanja ograničenja utvrdite zašto su zahtevi spori'],
    }),
    'apache.denied': () => ({
      title: 'Pristup odbijen zbog Apache konfiguracije',
      causes: ['Pravila Require/Deny ili ograničenja u .htaccess poklapaju se sa ovim zahtevima'],
      checks: ['Proverite pravila pristupa za odbijene putanje'],
    }),
    'apache.script-headers': () => ({
      title: 'Skripta je završila pre slanja zaglavlja',
      causes: [
        'CGI/FastCGI proces se srušio ili je prekinut',
        'Pogrešne dozvole ili interpreter za skriptu',
      ],
      checks: ['Potražite greške same skripte neposredno pre ove poruke'],
    }),
    'apache.htaccess': () => ({
      title: 'Neispravna direktiva u .htaccess',
      causes: [
        'Direktiva iz modula koji nije uključen',
        'Slovna greška posle izmene datoteke .htaccess',
      ],
      checks: ['Proverite direktivu navedenu u poruci i da li je njen modul učitan'],
    }),
    'apache.modsecurity': () => ({
      title: 'ModSecurity je blokirao zahteve',
      causes: [
        'Pravilo zaštitnog zida za veb aplikacije poklopilo je zahtev (ponekad je to lažno pozitivan rezultat)',
      ],
      checks: [
        'Pročitajte ID pravila u punoj poruci pre nego što odlučite da li ga treba prilagoditi',
      ],
    }),
    'apache.proxy-connect': () => ({
      title: 'Apache nije mogao da se poveže sa pozadinskim servisom',
      causes: ['Pozadinski servis je zaustavljen ili preopterećen'],
      checks: ['Proverite pozadinski servis i njegov soket ili port'],
    }),
    'apache.timeout': () => ({
      title: 'Apache: isteklo je vremensko ograničenje',
      causes: ['Spor pozadinski servis ili spor klijent'],
      checks: ['Proverite vreme odziva pozadinskog servisa za zahvaćene zahteve'],
    }),
    'apache.file-missing': () => ({
      title: 'Datoteka ne postoji',
      causes: ['Neispravni linkovi, uklonjene datoteke ili botovi koji pogađaju putanje'],
      checks: ['Pogledajte putanje; zanemarite šum od skenera'],
    }),
    'laravel.storage-permission': () => ({
      title: 'Laravel ne može da upisuje u storage',
      causes: ['Korisnik veb servera nema pravo upisa u storage/ ili bootstrap/cache'],
      checks: ['Proverite vlasnika i dozvole za storage/ i bootstrap/cache'],
    }),
    'laravel.app-key': () => ({
      title: 'Nedostaje Laravel ključ aplikacije',
      causes: ['APP_KEY nije podešen u okruženju'],
      checks: ['Proverite datoteku .env u izdanju koje je pušteno u rad'],
    }),
    'app.csrf': () => ({
      title: 'CSRF token se ne poklapa',
      causes: [
        'Istekle sesije (dugo otvoreni obrasci)',
        'Kolačići sesije se ne šalju (podešavanja domena, SameSite ili HTTPS)',
        'Keširanje stranica koje sadrže tokene',
      ],
      checks: [
        'Proverite da li pogađa sve korisnike ili samo stare sesije',
        'Proverite podešavanja kolačića sesije i keširanje stranica',
      ],
    }),
    'wordpress.db': () => ({
      title: 'WordPress: greška baze podataka',
      causes: ['Upit nekog dodatka ili teme ne uspeva', 'Problemi sa serverom baze podataka'],
      checks: ['Pročitajte ceo upit u primeru da biste videli koji dodatak ga je poslao'],
    }),
    'mail.smtp': () => ({
      title: 'Slanje e-pošte nije uspelo',
      causes: [
        'Pogrešni SMTP pristupni podaci, host ili port',
        'Server e-pošte odbija vezu ili pošiljaoca',
      ],
      checks: ['Proverite SMTP podešavanja i status provajdera e-pošte'],
    }),
    'redis.connection': () => ({
      title: 'Problem sa povezivanjem na Redis',
      causes: [
        'Redis je zaustavljen, ponovo se pokreće ili je nedostupan',
        'Pogrešna lozinka ili host',
      ],
      checks: ['Proverite da li Redis radi i da li je dostupan iz aplikacije'],
    }),
    'system.disk-full': () => ({
      title: 'Disk je pun',
      causes: ['Dnevnici, keševi, rezervne kopije ili otpremljene datoteke pune disk'],
      checks: [
        'Proverite slobodan prostor i popunjenost inode-ova; pronađite najveće direktorijume',
      ],
    }),
    'system.out-of-memory': () => ({
      title: 'Nestalo je memorije',
      causes: [
        'Proces koristi više memorije nego što je dostupno',
        'Previše radnih procesa za memoriju servera',
      ],
      checks: [
        'Proverite potrošnju memorije i da li dnevnik kernela u isto vreme beleži procese prekinute zbog nedostatka memorije (OOM kill)',
      ],
    }),
    'system.open-files': () => ({
      title: 'Previše otvorenih datoteka',
      causes: [
        'Ograničenje otvorenih datoteka (ulimit) je prenisko za broj veza',
        'Curenje deskriptora datoteka',
      ],
      checks: ['Uporedite ograničenje procesa sa brojem otvorenih veza'],
    }),
    'net.dns': () => ({
      title: 'Ime hosta nije moglo da se razreši',
      causes: ['DNS problemi na serveru', 'Pogrešno ili isteklo ime hosta u konfiguraciji'],
      checks: ['Razrešite host sa samog servera'],
    }),
    'tls.certificate': () => ({
      title: 'Problem sa TLS sertifikatom na odlaznoj vezi',
      causes: ['Istekao sertifikat na udaljenoj strani', 'Zastareo skup CA sertifikata na serveru'],
      checks: ['Proverite udaljeni sertifikat i CA sertifikate servera'],
    }),
    'net.connection-refused': () => ({
      title: 'Veza odbijena',
      causes: ['Ciljni servis ne radi ili sluša na drugom portu'],
      checks: ['Utvrdite host i port iz poruke i proverite taj servis'],
    }),
    'net.timeout': () => ({
      title: 'Istek vremena na mreži',
      causes: ['Spor ili nedostupan udaljeni servis', 'Pravila zaštitnog zida odbacuju saobraćaj'],
      checks: ['Utvrdite udaljenu krajnju tačku i testirajte je sa servera'],
    }),
  },

  labels: {
    severity: { critical: 'Kritično', warning: 'Upozorenje', info: 'Informacija' },
    report: {
      title: 'SupportKit dijagnostički izveštaj',
      generated: 'Napravljeno',
      input: 'Ulazni podaci',
      format: 'Format',
      detected: 'prepoznato automatski',
      chosen: 'izabrano ručno',
      timeRange: 'Vremenski opseg',
      coverage: 'Obuhvat',
      metrics: 'Ključni brojevi',
      findings: 'Nalazi',
      observed: 'Uočeno',
      causes: 'Mogući uzroci (nisu provereni)',
      checks: 'Šta proveriti',
      evidence: 'Dokazi',
      limitations: 'Ograničenja',
      redaction: 'Prikrivanje podataka',
      notAnonymous:
        'Podaci u ovom izveštaju su automatski prikriveni. Izveštaj nije anoniman: pregledajte ga pre nego što ga podelite.',
      noFindings: 'Nijedno pravilo nije dalo nalaz za ove podatke.',
      records: 'Analizirani zapisi',
      lines: 'Pročitane linije',
      invalid: 'Linije koje nije moguće obraditi',
      skipped: 'Preskočene linije',
      oversized: 'Linije preko ograničenja dužine',
      timeZone: 'Vremenska zona',
      requests: 'Zahtevi',
      errors: 'Greške',
      crawlers: 'Botovi',
      har: 'Mreža (HAR)',
      references: 'Reference',
      unverified: 'Neproverena hipoteza',
      hypotheses: 'Hipoteze (nisu proverene)',
      topPaths: 'Najtraženije putanje',
      errorPaths: 'Putanje sa serverskim greškama',
      statusCodes: 'Statusni kodovi',
      groups: 'Grupe grešaka',
      count: 'Broj',
      path: 'Putanja',
      share: 'Udeo',
      firstSeen: 'Prvo pojavljivanje',
      lastSeen: 'Poslednje pojavljivanje',
      crawler: 'Bot',
      verified: 'Provereno',
      mismatch: 'Van objavljenih opsega',
      url: 'URL',
      status: 'Status',
      level: 'Nivo',
      message: 'Poruka',
      timing: 'Vreme',
      size: 'Veličina',
      type: 'Tip',
      durations: 'Vremena odziva',
      example: 'Primer',
      method: 'Metod',
    },
    metrics: {
      requests: 'Zahtevi',
      serverErrorShare: 'Udeo grešaka servera (5xx)',
      clientErrorShare: 'Udeo grešaka klijenta (4xx)',
      distinctClients: 'Različite adrese klijenata',
      bytes: 'Bajtovi tela odgovora',
      p50: 'Medijana vremena odziva',
      p95: '95. percentil vremena odziva',
      automatedShare: 'Udeo automatizovanih klijenata',
      crawlerRequests: 'Zahtevi botova',
      verifiedCrawlerRequests: 'Zahtevi proverenih botova',
      entries: 'Zapisi',
      errorEntries: 'Zapisi o greškama i fatalnim greškama',
      groups: 'Grupe grešaka',
      incidents: 'Nagli porasti grešaka',
      harRequests: 'Zahtevi u HAR-u',
      harFailed: 'Neuspeli zahtevi',
      harTransfer: 'Preneto',
      harDuration: 'Trajanje snimanja',
    },
    detail: {
      requests: 'zahtevi',
      share: 'udeo',
      automated: 'automatizovani',
      other: 'ostali',
      p95: 'p95',
      mean: 'prosek',
      max: 'maks.',
      verified: 'potvrđeni',
      s4xx: '4xx',
      s5xx: '5xx',
      before: 'pre',
      count: 'broj',
      baseline: 'uobičajeni nivo',
      waitMs: 'čekanje',
      totalMs: 'ukupno',
      contentBytes: 'veličina',
      bytes: 'veličina',
      mime: 'tip',
      type: 'tip',
      error: 'greška',
      origin: 'poreklo',
      allowOrigin: 'dozvoljeno poreklo',
    },
    redacted: {
      secret: 'tajne',
      ip: 'adrese',
      email: 'adrese e-pošte',
      query: 'vrednosti parametara upita',
      'path-token': 'tokeni u putanjama',
      'url-credentials': 'pristupni podaci u URL-ovima',
      card: 'brojevi kartica',
      'user-path': 'korisnička imena u putanjama',
      cookie: 'kolačići',
      header: 'vrednosti zaglavlja',
      body: 'tela zahteva i odgovora',
      fragment: 'fragmenti URL-ova',
      user: 'korisnička imena',
    },
  },

  notes: {
    'time-floating': () =>
      'Vremenske oznake u ovom dnevniku nemaju vremensku zonu. Prikazane su onako kako su zabeležene (lokalno vreme servera) i nisu preračunate.',
    'time-assumed': (p) =>
      `Vremenske oznake bez vremenske zone tumačene su kao ${p.zone}, kako je zatraženo.`,
    'time-mixed': () =>
      'Neke vremenske oznake imaju vremensku zonu, a neke nemaju; vremena iz te dve grupe ne mogu se pouzdano upoređivati.',
    'time-none': () =>
      'Nije pronađena nijedna vremenska oznaka, pa analiza po vremenu nije bila moguća.',
    'time-offsets': (p) => `UTC pomaci u vremenskim oznakama: ${p.offsets}.`,
    'invalid-lines': (p, f) =>
      `Broj linija koje nije bilo moguće obraditi i koje nisu analizirane: ${f.n(n(p.invalid))} od ukupno ${f.n(n(p.lines))}.`,
    'oversized-lines': (p, f) =>
      `Broj preskočenih linija dužih od ograničenja dužine linije: ${f.n(n(p.count))}.`,
    truncated: () =>
      'Komprimovani ulaz se završio prerano ili je oštećen. Analizirano je sve do te tačke.',
    'unmapped-tail': (p, f) =>
      `Broj linija sa dodatnim poljima na kraju (na primer „${p.sample}“) koja format ne opisuje iznosi ${f.n(n(p.count))}. Da biste ih koristili, opišite ih obrascem dnevnika (log pattern).`,
    'duration-missing': () =>
      'Dnevnik ne beleži vreme odziva, pa analiza vremena odziva nije bila moguća.',
    'duration-ambiguous': (p) =>
      `Polje „${p.key}“ može biti trajanje, ali njegova jedinica nije dokumentovana. Da biste ga koristili, izričito ga mapirajte.`,
    'approximate-tables': (p, f) =>
      `Neke rangirane tabele dostigle su svoj kapacitet; brojevi u njima mogu biti manji za najviše ${f.n(n(p.max))}, a izostavljene stavke pojavile su se najviše toliko puta.`,
    'groups-approximate': () =>
      'Bilo je više različitih grupa grešaka nego što ograničenje praćenja dozvoljava; retke grupe mogu nedostajati.',
    'incidents-approximate': () =>
      'Neki brojevi grupa unutar naglih porasta grešaka su približni jer su te grupe praćene u grubljoj vremenskoj rezoluciji.',
    'visitors-not-people': () =>
      'Broj zahteva i različite adrese klijenata nisu posetioci: jedna osoba može da koristi više adresa, a mnogo ljudi može da deli jednu.',
    'bytes-include-headers': () =>
      'Broj bajtova u ovom dnevniku (sc-bytes) obuhvata i zaglavlja odgovora, ne samo telo.',
    'bandwidth-method': () =>
      'Protok je zbir veličina tela odgovora onako kako su zabeležene. Ne uključuje zaglavlja (osim ako ih format beleži), dodatni saobraćaj zbog TLS-a niti sve što isporuči CDN.',
    'crawler-not-visibility': () =>
      'Aktivnost botova pokazuje koji su automatizovani klijenti tražili stranice. Ne meri pozicije u pretrazi, pominjanja u odgovorima veštačke inteligencije, preporuke ni citiranja.',
    'crawler-no-ranges': () =>
      'IP opsezi botova nisu učitani, pa identitet nijednog bota nije mogao da se proveri; sva imena botova su onakva kakva su navedena u User-Agent zaglavlju.',
    'crawler-dataset-age': (p) =>
      `Provera botova koristila je zvanične skupove IP opsega preuzete dana ${p.date}. Operateri menjaju svoje opsege; osvežite skupove da biste dobili aktuelne rezultate.`,
    'crawler-private-ips': (p, f) =>
      `Broj zahteva botova koji su stigli sa privatnih adresa (proksi ili balanser opterećenja ispred servera) i zato nisu mogli da se provere iznosi ${f.n(n(p.count))}.`,
    'crawler-dns-unverified': () =>
      'Neki botovi mogu da se provere samo DNS upitima, koje SupportKit ne izvršava osim ako se to izričito zatraži (CLI: supportkit verify-dns).',
    'har-timings-missing': (p, f) =>
      `Za ${f.count(n(p.count), { one: 'stavku', few: 'stavke', other: 'stavki' })} nema podataka o merenju vremena.`,
    'har-timings-partial': (p, f) =>
      `Za ${f.count(n(p.count), { one: 'stavku', few: 'stavke', other: 'stavki' })} postoje samo delimični podaci o merenju vremena.`,
    'har-sizes-missing': (p, f) =>
      `Za ${f.count(n(p.count), { one: 'stavku', few: 'stavke', other: 'stavki' })} nema podataka o veličini.`,
    'har-types-inferred': (p, f) =>
      `Za ${f.count(n(p.count), { one: 'stavku', few: 'stavke', other: 'stavki' })} tip resursa je zaključen iz MIME tipa jer ga pretraživač nije zabeležio.`,
    'har-entries-truncated': (p, f) =>
      `Pojedinačno su navedene samo prve stavke (${f.n(n(p.kept))} od ${f.n(n(p.total))}), a sažeci obuhvataju sve.`,
    'redaction-warning': () =>
      'Prikrivanje podataka je automatsko i ne može da garantuje da je svaka osetljiva vrednost uklonjena. Pročitajte izveštaj pre nego što ga podelite.',
    'redaction-pseudonymized': () =>
      'IP adrese su zamenjene pseudonimima koji su dosledni u okviru ovog izveštaja. Pseudonimizovani podaci nisu anonimni.',
    'redaction-truncated': () => 'IP adrese su skraćene na svoju mrežu (/24 za IPv4, /48 za IPv6).',
    'redaction-kept-ips': () =>
      'IP adrese su zadržane nepromenjene. Ovaj izveštaj sadrži lične podatke.',
    filtered: (p, f) => `Broj zapisa isključenih aktivnim filterima: ${f.n(n(p.count))}.`,
    'rule-observed': (p, f) =>
      `Ovaj dokumentovani obrazac poklapa se sa ${f.count(n(p.count), { one: 'zapisom', few: 'zapisa', other: 'zapisa' })} u ${f.count(n(p.groups), { one: 'grupi', few: 'grupe', other: 'grupa' })}.`,
    'correlation-skipped': () =>
      'Dnevnik pristupa i dnevnik grešaka nisu uporedivani po vremenu jer za bar jedan od njih vremenska zona nije poznata. Da biste ih uporedili, podesite vremensku zonu dnevnika koji je nema.',
    'samples-excluded': () =>
      'Izvorne linije dnevnika nisu uključene; grupe grešaka prikazane su kao šabloni poruka iz kojih su uklonjene promenljive vrednosti.',
  },
};

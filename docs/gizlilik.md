# DynamicIsland — Gizlilik Politikası / Privacy Policy

Son güncelleme / Last updated: 26 Aralık 2026 / December 26, 2026

---

## Türkçe

DynamicIsland ("uygulama") hesap, reklam veya kullanım analitiği içermez. Kişisel verilerinizi
toplamaz, satmaz ve kendi sunucularına göndermez (uygulamanın bir sunucusu yoktur).

### Cihazınızda kalan bilgiler
Aşağıdaki bilgiler yalnızca ekranda göstermek için cihazınızda okunur; diske kaydedilmez ve medya bilgisi için
belirtilen durum dışında hiçbir yere gönderilmez:

- **Windows bildirimleri:** İzin verirseniz, gelen bildirimlerin uygulama adı, başlığı ve metni adada kısa süre gösterilir.
  Windows'ta "Rahatsız Etmeyin" açıkken gösterilmez. Ayarlardan kapatılabilir.
- **Medya bilgisi:** Çalan şarkı/videonun adı, sanatçısı, kapağı ve süresi Windows'un medya oturumundan okunur.
  **İstisna:** Çalan uygulama kapak görseli vermezse, kapağı bulmak için ad ve sanatçı bilgisi Apple'a gönderilir
  (aşağıdaki "İnternete gönderilen istekler" bölümüne bakın).
- **Pano geçmişi:** Kopyaladığınız son 20 metin yalnızca bellekte tutulur; uygulama kapanınca silinir, diske yazılmaz.
  Parola yöneticilerinin "izlenmesin / geçmişe eklenmesin" olarak işaretlediği kopyalar hiç kaydedilmez.
  Ayarlardan kapatılabilir.
- **Kamera / mikrofon göstergesi:** Uygulama kameranıza veya mikrofonunuza erişmez; yalnızca Windows'un "şu an
  kullanılıyor" kayıtlarını okuyarak bir gösterge noktası yakar.
- **İndirilenler klasörü:** Süren ve biten indirmeleri göstermek için klasördeki dosyaların adı ve boyutu izlenir;
  dosyaların içeriği okunmaz. Biten indirmenin yolu Geçici Depo'ya eklenir; bu, ayarlardan kapatılabilir.
- **Sistem durumu:** Ses seviyesi, parlaklık, pil, Wi-Fi / Bluetooth durumu ve yeni bağlanan ses/kamera cihazlarının adı.

### Cihazınızda saklanan bilgiler
- Ayarlarınız (dil, ekran seçimi, tema, kısayollar) ve Geçici Depo'ya eklediğiniz dosyaların **yolları**
  (dosyaların kendisi kopyalanmaz) uygulamanın yerel klasöründe saklanır.
- Ekran görüntüleri Resimler klasörünüze kaydedilir.
- Sorun giderme için yerel bir teknik günlük (`island.log`, en fazla ~1 MB) tutulur; bildirim, pano veya medya
  içeriği yazılmaz.

Uygulamayı kaldırdığınızda bu yerel veriler Windows tarafından silinir. Resimler klasörünüzdeki ekran görüntüleri kalır.

### İnternete gönderilen istekler
Uygulama yalnızca şu üç hizmete, yalnızca belirtilen bilgilerle istek gönderir:

| Hizmet | Ne zaman | Gönderilen bilgi |
|---|---|---|
| wttr.in (hava durumu) | Uygulama açılınca ve 30 dakikada bir; ayrıca uykudan dönünce, dil değişince ve bağlantı kurulamazsa yeniden | Yalnızca dil tercihi. Konum, isteğin IP adresinden hizmet tarafından tahmin edilir. |
| iTunes Search API (Apple) | Çalan uygulama kapak görseli vermezse | Çalan şarkının veya videonun adı ve sanatçısı (kapak aramak için). Bulunan kapak Apple'ın sunucusundan indirilir. |
| Google Favicon hizmeti | Web sitesi kısayolları gösterilirken: uygulama her açıldığında ve kısayollar değiştiğinde (hazır gelen Google kısayolu dahil) | Kısayoldaki sitenin alan adı (ör. youtube.com), ikonunu göstermek için |

Her internet isteğinde olduğu gibi bu hizmetler IP adresinizi de görür. Hizmetler kendi gizlilik politikalarına tabidir.
Uygulama kendiliğinden bunların dışında bir istek göndermez. Bir kısayola tıkladığınızda ilgili site veya uygulama,
bilgisayarınızda varsayılan olan programda açılır.

### İletişim
Sorularınızı uygulamanın Microsoft Store sayfasına yorum yazarak geliştiriciye iletebilirsiniz.

---

## English

DynamicIsland ("the app") has no accounts, ads or usage analytics. It does not collect, sell or send
your personal data to its own servers (the app has no servers).

### Information that stays on your device
The following is read on your device only to be shown on screen; it is not saved to disk and, except as noted for media
information, is not sent anywhere:

- **Windows notifications:** If you allow it, the app name, title and text of incoming notifications are briefly shown
  on the island. Not shown while Windows "Do not disturb" is on. Can be turned off in Settings.
- **Media information:** Title, artist, artwork and duration of what's playing, read from Windows' media session.
  **Exception:** If the playing app provides no artwork, the title and artist are sent to Apple to look it up
  (see "Requests sent to the internet" below).
- **Clipboard history:** The last 20 texts you copy are kept in memory only; they are erased when the app closes and
  never written to disk. Copies that password managers mark as "do not monitor / do not add to history" are never
  saved. Can be turned off in Settings.
- **Camera / microphone indicator:** The app does not access your camera or microphone; it only reads Windows'
  "currently in use" records to light an indicator dot.
- **Downloads folder:** The names and sizes of files in this folder are watched to show downloads in progress and
  when they finish; file contents are not read. The path of a finished download is added to the Shelf; this can be
  turned off in Settings.
- **System status:** Volume, brightness, battery, Wi-Fi / Bluetooth state and the names of newly connected audio/camera devices.

### Information stored on your device
- Your settings (language, display, theme, shortcuts) and the **paths** of files you add to the Shelf (the files
  themselves are not copied) are stored in the app's local folder.
- Screenshots are saved to your Pictures folder.
- A local technical log (`island.log`, at most ~1 MB) is kept for troubleshooting; it never contains notification,
  clipboard or media content.

Windows deletes this local data when you uninstall the app. Screenshots in your Pictures folder remain.

### Requests sent to the internet
The app contacts only these three services, only with the information listed:

| Service | When | Information sent |
|---|---|---|
| wttr.in (weather) | When the app starts and every 30 minutes; also after sleep, after a language change and as a retry when the connection fails | Only your language preference. The service estimates location from the request's IP address. |
| iTunes Search API (Apple) | When the playing app provides no artwork | Title and artist of the song or video that is playing (to look up artwork). Artwork that is found is downloaded from Apple's server. |
| Google Favicon service | When website shortcuts are displayed: each time the app starts and when shortcuts change (including the built-in Google shortcut) | The domain of the site in the shortcut (e.g. youtube.com), to show its icon |

As with any internet request, these services also see your IP address. They are subject to their own privacy policies.
The app makes no other requests on its own. When you click a shortcut, the site or app opens in your computer's
default program.

### Contact
For questions, you can reach the developer by leaving a review on the app's Microsoft Store page.

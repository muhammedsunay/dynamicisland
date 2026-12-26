# DynamicIsland

Windows için, ekranın üst ortasında duran küçük bir ada. Müziği, bildirimleri ve indirmeleri gösterir, tıklayınca hızlı ayarların olduğu bir panele dönüşür.

[English](#english)

![Müzik, saat, hava durumu, ses ve hızlı ayarların bulunduğu panel](docs/gorseller/tr-1.png)

## Özellikler

- **Müzik ve video:** Kapak, şarkı adı, süre, oynatma ve sarma. Müzik karosu albüm kapağının rengini alır.
- **Bildirimler:** Windows bildirimleri adada görünür, tıklayınca gönderen uygulama açılır. "Rahatsız Etmeyin" moduna uyar.
- **İndirmeler:** Süren indirmenin hızı ve tamamlandı bildirimi.
- **Geçici Depo:** Dosyaları adaya bırak, sonra istediğin yere sürükle.
- **Pano geçmişi:** Son 20 metin yalnızca bellekte tutulur.
- **Hızlı ayarlar:** Wi-Fi, Bluetooth, hoparlör, mikrofon, ses düzeyi ve ses çıkışı seçimi.
- **Ekran görüntüsü:** Tek tıkla kaydeder, panoya kopyalar ve depoya ekler.
- **Görünüm:** Açık, koyu ve otomatik tema, vurgu renkleri, Türkçe ve İngilizce arayüz.
- Tam ekran uygulamalarda gizlenir, birden fazla monitörü destekler.

| Geçici Depo | Ayarlar |
|---|---|
| ![Depoya bırakılan dosyalar](docs/gorseller/tr-3.png) | ![Ayarlar ekranı](docs/gorseller/tr-2.png) |

Paneli klavyeden açmak için `Ctrl+Alt+Space` kullanılır. Bu kısayol doluysa uygulama `Alt+Shift+Space` veya `Win+Alt+I` kısayolunu dener.

## Kaynaktan çalıştırma

Gereksinimler: Windows 10 1809 veya üstü ve [Node.js](https://nodejs.org/).

```
npm install
npm run build:helper
npm start
```

`build:helper`, Windows API'lerini okuyan yardımcı programı derler. Windows ile gelen .NET Framework derleyicisini kullandığı için ek SDK gerekmez. Microsoft Store paketi üretmek için `npm run build:store` çalıştırılır.

## Nasıl çalışıyor?

Arayüz Electron ile, Windows'a erişen kısım C# ile yazıldı. İki süreç satır başına bir JSON mesajıyla haberleşir.

| Dosya | Görevi |
|---|---|
| `main.js` | Ana süreç: pencere, sistem tepsisi, indirme ve pano izleme, ayarlar |
| `preload.js` | Arayüzün ana süreçle konuşabildiği izinli kanallar |
| `index.html` | Arayüz, çeviriler ve simgeler |
| `helper/IslandHelper.cs` | Medya, bildirim, ses, parlaklık, Wi-Fi ve Bluetooth erişimi |
| `build/` | Microsoft Store paketinin manifesti ve görselleri |

Arayüzün Node.js erişimi yoktur, `contextIsolation` ve `sandbox` açık çalışır.

## Gizlilik

Hesap, reklam ve kullanım takibi yok. Bildirimler ve pano geçmişi bilgisayardan çıkmaz. Uygulama internete üç şey için bağlanır:

- **Hava durumu:** wttr.in
- **Site simgeleri:** Google'ın simge hizmeti, kısayoldaki sitenin alan adıyla
- **Eksik albüm kapakları:** Apple'ın iTunes araması, çalan parçanın adı ve sanatçısıyla

Ayrıntılar: [gizlilik politikası](docs/gizlilik.md). Sürüm notları: [CHANGELOG.md](CHANGELOG.md).

Bu proje yapay zekâ desteğiyle geliştirildi. Apple, Microsoft, Google veya Spotify ile bağlantısı yoktur.

---

## English

DynamicIsland adds a small island to the top center of your Windows desktop. It shows music, notifications and downloads, and expands into a panel with quick settings when you click it.

- Now playing with artwork, seeking and playback controls
- Windows notifications, download speed and device alerts
- A shelf for parking files, plus in-memory clipboard history
- Toggles for Wi-Fi, Bluetooth, sound and microphone, and one-click screenshots
- Light, dark and automatic themes, with an English and Turkish interface

**Run from source** (Windows 10 1809 or later, Node.js required):

```
npm install
npm run build:helper
npm start
```

The interface is built with Electron. A small C# helper talks to the Windows APIs and is compiled with the .NET Framework compiler that ships with Windows, so no extra SDK is needed.

**Privacy:** no accounts, ads or tracking. The app goes online only for weather, website icons and missing album artwork. See the [privacy policy](docs/gizlilik.md).

Built with AI assistance. Not affiliated with Apple, Microsoft, Google or Spotify.

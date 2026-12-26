# Sürüm notları

## 1.2.0

### Yeni
- Süren indirmeler: küçük adada hız, depoda indirilen boyut ve hız (tarayıcı bildirmediği için yüzde gösterilmez)
- Bildirime tıklayınca gönderen uygulama açılır; penceresi zaten açıksa öne gelir
- Birden fazla ses çıkışı varsa paneldeki ses karosundan çıkış değiştirilebilir; simge seçili cihazın türünü gösterir (hoparlör, kulaklık, ekran)

### Düzeltme
- Görev çubuğu otomatik gizleniyorken büyütülmüş pencereler artık tam ekran sayılmaz; ada kaybolmaz
- Panel kapanırken açılan depo ya da tanıtım görünmez kalmaz; kapanırken fare, tıklama ve kısayol çalışır
- Depo fare uzaktayken kapatılınca ada ekranda takılı kalmaz
- Tam ekran video/oyun açıkken diğer monitöre geçilince ada videonun üstüne çıkmaz
- Depoya klasör bırakılabilir; çıkarılmış USB ya da kapalı ağ sürücüsündeki dosyalar depodan silinmez
- Pano geçmişi: uzun metinler 5000 karakterde kesilmez, geçmiş kapalıyken dosya yolu kaydedilmez, 20 kayıt sınırı aşılmaz, "kopyalandı" onayı görünür
- Kısayollar: "Yol olarak kopyala" ile alınan tırnaklı yollar ve `localhost:3000` gibi adresler çalışır; açılamayacak metinler kabul edilmez
- Çok satırlı bildirimler taşmaz; bildirim simgesinin yerine albüm kapağı geçmez
- Aynı parçaya dönünce kapak kaybolmaz; geç gelen kapak yeni şarkının kapağını ve rengini bozmaz
- Yatay kaydırma sesi kısmaz; dokunmatik yüzeyde ses sıçramaz
- Windows'un reddettiği Wi-Fi/Bluetooth değişikliğinde düğme gerçek duruma döner
- İndirilenler klasöründeki eski bir belgeyi kaydetmek indirme sayılmaz; klasör izleme koparsa yeniden kurulur
- Kar sağanağı, kar fırtınası ve buz taneleri doğru simgeyle; çevrilmeden gelen hava durumları Türkçe gösterilir
- Pilsiz bilgisayarda pil yerine "Sistem" yazar; Esc paneli kapatır; bozuk kayıtlı ayarlar arayüzü durdurmaz

### Görünüm
- Baştan tasarlandı: üst kenardan ayrık küçük kapsül ve renkli karolardan oluşan panel
- Açık, koyu ve Windows temasını izleyen otomatik görünüm; dört yeni vurgu rengi
- Müzik karosu albümün, hava karosu havanın rengini alır; şarkı adı ve sanatçı ayrı satırlarda
- Ses ve parlaklık göstergesinde kapsülün kendisi dolar
- Ayarlar adanın içinde açılır; tek ekranda ekran seçimi gizlenir
- Pano geçmişine panelden tek tıkla ulaşılır

## 1.1.2

### Yeni
- Tam ekranda gizli olan ada, klavye kısayolu veya tepsi menüsüyle geçici olarak çağrılabilir; panel kapanınca yeniden gizlenir

### Kararlılık
- Arayüz donduğunda hemen yeniden başlatılmaz; 12 sn içinde kendiliğinden toparlanırsa dokunulmaz (yavaş açılışlarda gereksiz yeniden başlatmayı önler)
- Arayüz ilk yükleme bitmeden çökerse ses, Wi-Fi/Bluetooth ve medya bilgileri artık geri yüklenir
- Hata günlüğü donma, toparlanma ve yeniden yüklemeyi ayrı ayrı yazar

## 1.1.1
- Yalnızca sürüm numarası değişti (kod 1.1.0 ile aynı)

## 1.1.0

### Yeni
- Uygulamanın adı "DynamicIsland" oldu; eski ayarlar yeni veri klasörüne otomatik taşınır
- Windows bildirimlerini adada gösterme; "Rahatsız Etmeyin" açıkken susar
- İndirme tamamlandı bildirimi ve indirilen dosyanın Geçici Depo'ya eklenmesi
- Pano geçmişi (yalnızca bellekte; parola yöneticisi kopyaları kaydedilmez)
- Tek tıkla ekran görüntüsü (adanın bulunduğu ekran; kaydeder, panoya kopyalar, depoya ekler)
- Hızlı geçişler: Wi-Fi, Bluetooth, hoparlör, mikrofon
- Özelleştirilebilir uygulama / web sitesi kısayolları
- Şarj takıldı/çıkarıldı, düşük pil ve cihaz bağlandı bildirimleri; aynı anda gelenler sırayla gösterilir
- Klavye kısayolu (Ctrl+Alt+Space; kullanılıyorsa Alt+Shift+Space veya Win+Alt+I)
- Fare tekerleğiyle ses ayarı, çoklu monitör desteği, İngilizce arayüz
- Sistem tepsisi menüsü, ilk açılış tanıtımı, ayarlarda sürüm bilgisi

### İyileştirmeler
- Gerçek medya bilgisi (Windows medya oturumu): doğru süre, sarma, oynatma durumu, uygulamanın kendi kapağı
- Yeni tasarım: tutarlı SVG ikonlar, çizilmiş pil, şarkı süresi, açma/kapama anahtarları, dosya türü kutucukları
- Arka plan izleyicileri derlenmiş tek bir yardımcıya taşındı: bellek ~840 MB → ~390 MB, boşta işlemci kullanımı
  yaklaşık üçte birine indi, açılışta veriler 5–8 sn yerine 1 sn içinde gelir
- Ada gizliyken animasyonlar durur; imleç uzaktayken daha seyrek kontrol edilir
- Store ikonları yeniden üretildi (artık ezik değil; tüm ölçek ve görev çubuğu boyutları)
- Ses kaydırıcısı açılışta gerçek değeri gösterir ve sürüklerken geri zıplamaz

### Güvenlik ve kararlılık
- Arayüz Node.js erişimi olmadan, yalıtılmış (contextIsolation + sandbox) çalışır; içerik güvenlik politikası eklendi
- Arayüz çökerse kendini yeniden yükler ve son durumu geri alır
- Hata günlüğü (`%APPDATA%\DynamicIsland\island.log`)
- Store sürümünde "Windows ile Başlat" çalışır (StartupTask)
- Geçici Depo'da silinmiş dosyalar otomatik temizlenir

## 1.0.3
- İlk Microsoft Store sürümü

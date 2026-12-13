# Sekme Eşitleyici kurulum ve kullanım kılavuzu

Sekme Eşitleyici, bir öğrenci formuna girdiğiniz ortak alanları ve seçtiğiniz resimleri aynı sitedeki diğer öğrenci sekmelerine aktarır. Örneğin bir sınıfın tüm öğrencileri için aynı açıklamayı ve görseli kullanabilirsiniz.

## Chrome veya Edge’e kurulum

1. GitHub’da **Code → Download ZIP** ile projeyi indirin ve ZIP dosyasını çıkarın. Proje zaten bilgisayarınızdaysa mevcut klasörü kullanabilirsiniz.
2. Tarayıcınızın adres çubuğuna Chrome için `chrome://extensions`, Edge için `edge://extensions` yazın.
3. **Geliştirici modu** seçeneğini açın.
4. **Paketlenmemiş öğe yükle** (**Load unpacked**) düğmesine basın. Çıkardığınız proje klasörünün içindeki `extension` klasörünü seçin. `manifest.json` dosyası bu klasörün içinde olmalıdır.
5. Araç çubuğunun **Uzantılar** menüsünden **Sekme Eşitleyici**’yi açın. İsterseniz eklentiyi araç çubuğuna sabitleyin.

[Chrome kurulum adımları](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked) · [Edge kurulum adımları](https://learn.microsoft.com/microsoft-edge/extensions-chromium/getting-started/extension-sideloading)

## Açık öğrenci sekmelerini doldurma

1. Öğrenci formlarını **aynı tarayıcı penceresinde** açın. Birini ana sekme olarak kullanın.
2. Ana sekmede tüm sınıfa ait ortak bilgileri girin. Görsel ekleyecekseniz ana formun dosya alanından resmi seçin.
3. Bu sekmedeyken eklentiyi açın. Görsel aktarımı için **Seçili resimleri de kopyala** kutusunu işaretleyin. **Bu sekmeyi ana yap** düğmesine basın ve tarayıcı sorduğunda site erişimine izin verin.
4. **Kopyalanacak alanlar** listesinden yalnızca tüm öğrenciler için ortak olan alanları işaretleyin. Öğrenci adı ve numarası gibi kişiye özel alanların kutularını boş bırakın.
5. **Hedef sekmeler** listesinden doldurmak istediğiniz sekmeleri seçin. Listedeki her sekme hedefse **Tüm sekmeleri seç** seçeneğini kullanabilirsiniz.
6. **Seçimi uygula** düğmesine basın. Eklenti kaç hedefte alan doldurulduğunu gösterir. Formları kontrol edin ve gönderme işlemini sitede kendiniz yapın.

Öğrenci sekmelerinin adresleri birebir aynı olabilir. Açık sekmeleri elle seçerken adres kuralı gerekmez. Eklenti her hedefi ayrı bir tarayıcı sekmesi olarak işler.

## Yeni açılan sekmeleri otomatik doldurma

Ortak alanları seçtikten sonra **Adres kuralına uyan yeni sekmeleri otomatik doldur** kutusunu açın. Öğrenciyi belirleyen adres parçasına göre kuralı girin ve **Seçimi uygula** düğmesine basın.

| Öğrenci adresleri | Eklentide ayarlanacak kural |
| --- | --- |
| `/ogrenci/101/form` ve `/ogrenci/102/form` | **Adres yolu** kutusuna `/ogrenci/*/form` yazın. |
| `/form?ogrenci=101&sinif=7A` ve `/form?ogrenci=102&sinif=7A` | **Adres yolu** `/form` olarak kalsın. **Değişebilecek sorgu parametreleri** altında yalnızca `ogrenci` seçin. |
| `/sinif/7A/ogrenci/101/form` ve `/sinif/7A/ogrenci/102/form` | `/sinif/7A/ogrenci/*/form` yazın. Böylece sınıf bölümü sabit kalır. |

`*` boş olmayan tek bir yol parçasını eşleştirir. Seçmediğiniz sorgu parametrelerinin değerleri sabit kalır. Örneğin `sinif=7A` sabitken `sinif=7B` adresi kurala girmez. Otomatik doldurma, kuralı kaydettikten sonra aynı pencerede açılan ve form yapısı eşleşen sekmelerde çalışır. Önceden açık sekmeleri **Hedef sekmeler** listesinden seçin.

## Resimler ve oturum

- Resim aktarımı, standart bir dosya alanında seçili PNG, JPEG, WebP, GIF, AVIF, BMP, TIFF, HEIC, HEIF ve ICO dosyalarını destekler. Oturum başına toplam sınır 6 MiB ve 40 resimdir. Hedef sayfa, resim seçildiğinde kendi yüklemesini başlatabilir.
- Eklenti dolu metin ve dosya alanlarını, varsayılandan farklı seçimleri, parolaları ve tanıyabildiği ödeme veya doğrulama alanlarını korur.
- Ana sekmedeki ortak bilgiler değişirse **Ana sekmedeki veriyi yenile** düğmesine basın ve alan, hedef veya adres kuralı seçimini tekrar uygulayın.
- İşiniz bitince **Oturumu durdur ve sil** düğmesine basın. Kopyalanan veriler tarayıcı belleğinden silinir. Ana sekmenin kapanması, adresinin değişmesi veya tarayıcının yeniden başlatılması da oturumu sonlandırır. Hedef formlara daha önce yazılmış alanları gerektiğinde sayfada düzenleyebilirsiniz.

## Sorun giderme

| Durum | Kontrol edilecekler |
| --- | --- |
| Panelde sadece ana sekme düğmesi ve resim seçeneği var | Ana formda en az bir ortak alanı doldurun, **Bu sekmeyi ana yap** düğmesine basın ve istenirse site erişimine izin verin. Panel kapanırsa tekrar açın. Form okunduğunda **Kopyalanacak alanlar** ve **Hedef sekmeler** görünür. Form okunamadıysa nedenini düğmenin altındaki mesajda görebilirsiniz. |
| Hedef sekme listede görünmüyor | Sayfanın tamamen yüklenmesini bekleyin. Hedefin ana sekmeyle aynı pencerede, aynı alan adı, protokol ve bağlantı noktasında olduğunu kontrol edin. Listeyi yenilemek için eklentiyi kapatıp tekrar açın. |
| Yeni bir sekme doldurulmadı | Otomatik kuralı kaydettikten sonra sekmeyi açtığınızı, adres yolunun ve sabit sorgu değerlerinin eşleştiğini kontrol edin. |
| Bazı alanlar atlandı | Dolu, devre dışı veya eşleşmesi belirsiz alanlar atlanır. Aynı kökendeki gömülü formlar, açık Shadow DOM ve düzenlenebilir kutulardaki düz metin desteklenir. Farklı kökenden gömülen form, kapalı Shadow DOM ve bazı özel bileşenler siteye özel uyarlama gerektirebilir. |
| Resim görünmüyor | Ana sekmede resim dosyasının hâlâ seçili olduğunu, eklentide hem resim aktarımını hem ilgili dosya alanını işaretlediğinizi ve hedef dosya alanının bu biçimi kabul ettiğini kontrol edin. |

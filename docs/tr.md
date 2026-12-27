# DizeLint

**Uygulamandaki bozuk çevirileri kullanıcılarından önce bulur.** Hesap, dosya yükleme ve ayar gerekmez.

[**Tarayıcıda dene**](https://orxanmammadov.github.io/dizelint/) · [npm](https://www.npmjs.com/package/dizelint) · [GitHub Marketplace](https://github.com/marketplace/actions/dizelint-locale-review) · [English](../README.md)

## Başla

Projenin klasöründe çalıştır. Node.js 20 veya üstü yeterli. Metinleri kendisi bulur ve hiçbir dosyayı değiştirmez.

```sh
npx dizelint
```

Node.js yoksa [sayfayı aç](https://orxanmammadov.github.io/dizelint/), bir GitHub projesinin adresini gir veya klasör seç. Kendi dosyaların cihazından çıkmaz.

## Her pull request'i denetle

```sh
npx dizelint init
```

Ayar dosyasını ve GitHub iş akışını yazar. Bugünkü sorunlar bir kez kaydedilir, denetimi **yalnızca yeni sorunlar** düşürür. Eksik çeviriler düşürmez. Dosyaları commit'lemen yeterli.

## Neleri bulur?

- **Bozuk değişkenler:** `Hi {name}` metni `Selam {ad}` olmuşsa kullanıcı adını değil “{ad}” yazısını görür.
- **Eskimiş çeviriler:** İngilizce metin değişmiş, çeviri eski anlamda kalmıştır.
- **Bozuk mesajlar:** Kapanmamış bir çoğul veya etiket yüzünden uygulama hata gösterebilir.
- **Değişen sayılar:** Asıl metin “en az 8 karakter” derken çeviri “en az 6” diyorsa bunu gösterir.
- **Karışan zıtlar:** “Göster” ile “Gizle” aynı çeviriye sahipse bunu gösterir.
- **Karışan diller:** Japonca metinde kalmış Korece bir kelime gibi, başka alfabeden kelimeleri gösterir.
- **Bozuk bağlantılar:** `[burada] (https://…)` gibi, boşluk yüzünden çalışmayan Markdown bağlantılarını bulur.
- **Eksik metinler ve çoğul biçimleri**
- **Koddaki hatalar**
- **Kullanılmayan metinler:** `npx dizelint unused` hiçbir kodun göstermediği metinleri ve kodun onları hangi commit’te bıraktığını listeler. `--remove` onları bütün dillerden siler.
- **Anahtarı yeniden adlandırma:** `npx dizelint rename cart.title basket.title`, anahtarı bütün dillerde ve kodda değiştirir. `cart.title` → `shop.heading` metni yanındaki `shop` dosyasına taşır. Emin olamadığı yerleri satır numarasıyla listeler.
- **Zaten çevrilmiş metinler:** `npx dizelint fill`, eksik bir metnin aynısı projenin başka yerinde çevrilmişse o çeviriyi buraya da yazar.
- **Excel’de çeviri:** `npx dizelint export tr`, eksik ve bozuk metinleri bir Excel dosyasına yazar. Çevirmen doldurunca `npx dizelint import translations-tr.xlsx` metinleri yerlerine koyar ve değişkeni bozulanları reddeder.
- **Koda yazılmış metinler:** `npx dizelint hardcoded`, `<button>Save</button>` gibi hiçbir dile çevrilemeyen metinleri listeler. Metin dil dosyasında zaten varsa anahtarını da gösterir. `--fix` metnin yerine o anahtarı yazar.

Çevirinin güzel olup olmadığını değerlendirmez. Yanlış bir bulguyu `dizelint accept` ile bilinenlere ekleyebilirsin.

[Türkçe kılavuz](kilavuz.tr.md) · [İngilizce ayrıntılar](../README.md#documentation) · [Katkı rehberi](../CONTRIBUTING.md) · [MIT lisansı](../LICENSE)

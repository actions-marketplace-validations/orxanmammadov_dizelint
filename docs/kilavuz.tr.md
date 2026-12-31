[← DizeLint](tr.md)

# Türkçe kılavuz

## Eskimiş çevirileri bul

İngilizce metin değişir, öbür dillerde eski anlam kalır. Eksik anahtar olmadığı için hiçbir şey uyarmaz. DizeLint bunu Git geçmişinden bulur. Hesap, ek dosya veya kurulum istemez.

```sh
dizelint locales --only outdated
```

Tarayıcıda bir GitHub projesi aç ve **Eskimişleri bul** düğmesine bas. Bütün diller, asıl dosyanın tüm geçmişiyle karşılaştırılır. Pull request'lerde Action'a `outdated: 'true'`, `actions/checkout` adımına `fetch-depth: 0` ekle. Araç kelimeleri karşılaştırır, anlamı bilmez. **Anlamı yapay zekâya sor** düğmesi, kullandığın yapay zekâya yapıştıracağın soruyu hazırlar ve cevaba göre anlamı aynı kalanları gizler. Model yanılabilir, bu yüzden sonuçlar uyarıdır.

## GitHub projesi denetleme

Sayfaya `github.com/sahip/ad` gibi bir adres gir. Projenin bütün dilleri, tamamlanma yüzdeleri ve bozuk metinleri görünür. İndirme veya kurulum gerekmez. **GitHub’da göster** hatalı satırı açar. **Projeye bildir**, bozuk çevirileri satır bağlantılarıyla İngilizce bir metin olarak hazırlar. Göndermeden önce metni kontrol et ve projenin katkı rehberini oku.

Yalnızca herkese açık projeler açılır. Sayfanın interneti kullanan tek bölümü budur, kendi dosyaların gönderilmez. GitHub oturum açmadan saatte 60 isteğe izin verir.

Örnek: [NewPipe çevirilerini aç](https://orxanmammadov.github.io/dizelint/#TeamNewPipe/NewPipe).

## Kurulum gerektirmeyen deneme

1. `index.html` dosyasını bilgisayarına indirip tarayıcıda aç ve **Hazır örneği aç** düğmesine bas. Örnekteki Türkçe çeviride bilerek bırakılmış beş sorun var.
2. Metni düzeltip **Kaydet** düğmesine bas. **Geri al** ile önceki hâle dönebilirsin.
3. **Klasör aç** düğmesine bas veya klasörü sayfaya bırak. Her dil için tamamlanma yüzdesi ve hata sayısı görünür. Bir dile tıklayıp düzeltmeye başla.
4. Yalnızca iki dosyan varsa **İki dosyayı karşılaştır** düğmesine bas. Dosyaları seç veya içeriklerini yapıştır.
5. Bulguları gözden geçir. **Çeviriyi indir** değişikliklerini yeni bir dosyaya kaydeder. **Rapor** tüm bulguları JSON olarak indirir. Rapor önerilen metinleri de içerir.

Dosyalar cihazında kalır. Sekmeyi kapatmadan önce değişikliklerini indir. Tarayıcı sürümü dosya başına 5 MB kabul eder. Büyük dosyalar için komut satırını kullan.

## GitHub Actions ile çeviri kontrolü

[Örnek iş akışındaki](github-actions.md#check-a-pull-request-with-github-actions) dosya yollarını projenle eşleştir. Çevirilerin henüz eksikse varsayılan ayarlarla başlayabilirsin. Kaynak metinle aynı kalan ICU dalları uyarı olarak gösterilir. Örneğin “all 5 koltuk” ifadesinde sayı doğru görünse de “all” çevrilmemiş olabilir. Uyarıyı değerlendirmeden otomatik düzeltme yapma.

Aynı denetimi bağımlılık kurmadan Node.js 20 veya üstü ile proje klasöründe çalıştırabilirsin. Dosya yolları bu klasöre göre yazılmalı.

```sh
node review.cjs examples/en.json examples/az.json
```

## Komut satırı

Node.js 20 veya daha yeni bir sürümle proje klasöründe çalıştır.

```sh
npm ci
npm test
node bin/dizelint.js examples/en.json examples/az.json
node bin/dizelint.js examples/en.json examples/tr.json --only placeholder,icu
node bin/dizelint.js examples
```

Klasör verirsen bütün diller bulunup İngilizce dosyalarla karşılaştırılır. `en.json`, `en/common.json` ve `messages.en.json` düzenleri tanınır. Kaynak dil İngilizce değilse `--source-language tr` gibi belirt. Dil başına klasör kullanılan projelerde hiç oluşturulmamış çeviri dosyaları da bildirilir. GitHub Actions için aynı iş `directory: locales` ayarıyla yapılır.

`dizelint locales --fix`, `{şehir}` yerine `{city}` yazmak gibi kesin değişken düzeltmelerini bütün dosya türlerine uygular. Yalnızca değişken değişir. Laravel dosyalarında bilinmeyen adın ekini ayırt edemez: `:adın`, `:name` olur ve eki yeniden yazman gerekir. Önce çalışmanı commit’le, sonra farkı gözden geçir. `--format table` her dilin tamamlanma yüzdesini gösterir. GitHub Actions aynı tabloyu çalışmanın özet sayfasına ekler.

`export default { … }` içeren `en.ts` ve `tr.js` gibi JavaScript ve TypeScript dosyaları da okunur, `enUS.ts` ve `trTR.ts` adları tanınır. Kod çalıştırılmaz. Fonksiyon gibi hesaplanan değerlerin yalnızca varlığına bakılır.

Aynı anahtar iki kez yazılmışsa ilk metin kaybolur. DizeLint bunu bildirir ve dosyanın kalanını denetlemeye devam eder.

Laravel gibi projelerin `return [ … ];` biçimindeki PHP dil dosyaları da okunur. PHP kodu çalıştırılmaz. `:name` değişkenleri denetlenir, `:nameın` gibi ek almış kullanımlar kabul edilir. Laravel’in JSON dosyaları için `--syntax laravel` kullan.

Flutter’ın `.arb` dosyaları komut satırında, GitHub Action’da ve tarayıcı sayfasında denetlenir. `@` ile başlayan açıklama anahtarları karşılaştırılmaz. Dosya adıyla uyuşmayan `@@locale` hata sayılır, çünkü Flutter bu durumda derlemeyi durdurur.

Android projelerinin `values/strings.xml` dosyaları `values-tr/strings.xml` gibi çevirileriyle karşılaştırılır. `%1$s` gibi değişkenler ve çoğul biçimleri denetlenir. Eksik çeviride Android İngilizce metni gösterir, bu yüzden önce `--only placeholder,type,blank,plural,tag` ile bozuk çevirileri aramak iyi bir başlangıçtır.

iPhone ve Mac uygulamalarının `tr.lproj/Localizable.strings` dosyaları `en.lproj` veya `Base.lproj` klasöründeki kaynakla karşılaştırılır. `%@` ve `%lld` gibi değişkenler denetlenir. Numarasız `%@` ile `%d` yer değiştirmişse hata verilir, çünkü uygulama çökebilir. UTF-16 dosyalar da okunur ve aynı kodlamayla kaydedilir. `.stringsdict` dosyalarındaki çoğul biçimler de denetlenir.

Yeni Xcode projelerinin bütün dilleri tek dosyada tutan `.xcstrings` dosyaları da denetlenir ve düzenlenir: `dizelint Localizable.xcstrings`. Kaynak dil dosyanın içinden okunur. `new` işaretli metinler eksik sayılır. Düzeltme yalnızca o metnin bölümünü değiştirir.

gettext `.po`, XLIFF (`.xlf`), Java `.properties` ve .NET `.resx` dosyaları da denetlenir ve düzeltilir. `.po` ve XLIFF dosyaları asıl metinleri de içerdiği için tek başına verilebilir: `dizelint tr.po`. gettext’in kullanmadığı `fuzzy` çeviriler eksik sayılır. Java dosyalarında `{0}` değişkenini etkisiz bırakan tek kesme işaretleri (`L'article {0}`) bulunur.

Rails, Symfony ve vue-i18n projelerinin `.yml` ve `.yaml` dosyaları da okunur. `%{name}` ve `%name%` değişkenleri denetlenir. Türkçe bir Rails dosyası yanlışlıkla `en:` ile başlıyorsa hata verilir. Bütün bu dosyalar tarayıcı sayfasında da açılır ve düzenlenir. Dosyanın düzeni, tırnakları ve yorumları korunur. Kod olan veya birkaç anahtarın paylaştığı değerler elle değiştirilmelidir. Kaynakta olmayan bir anahtar her dosya türünde silinebilir. `dizelint locales --prune` hepsini birden siler. Önce projenin kodunu okur ve kodda geçen veya `'error.' + code` gibi parçalardan oluşabilen anahtarlara dokunmaz. Veritabanından veya sunucudan gelen anahtarları `--code disari-aktarim.csv` ile bir dosyadan okutabilir veya `--keep "errors.*"` ile koruyabilirsin. Farkı yine gözden geçir. Tarayıcı sayfasındaki **Kodu tara** düğmesi aynı denetimi açılan klasörde veya GitHub projesinde yapar. `dizelint locales --code src` ise kodda kullanılan ama kaynak dosyada olmayan anahtarları bulur.

`dizelint locales --code src` uygulamanın kodunu da okur. Kodun istediği ama hiç yazılmamış metinleri (`undefined`) ve metinde olup kodun doldurmadığı değişkenleri (`unfilled`) dosya ve satırıyla gösterir. Metin `{phase}` ve `{message}` isterken kod yalnızca `phase` verirse kullanıcı her dilde bir boşluk görür. `dizelint init` bu denetimi kendiliğinden açar, istemezsen `--code none` ekle. Değişken denetimi JavaScript, TypeScript, Vue, Svelte, Astro ve HTML dosyalarını okur.

`dizelint unused`, asıl dilde olup hiçbir kodun göstermediği metinleri ve bunların kaç çevirisi olduğunu listeler. Git geçmişine bakarak kodun metni hangi commit’te bıraktığını da gösterir. `--remove` onları bütün dillerden siler, dosyaların kalanı değişmez. Geri kalanlar için, sunucudan gelen bir metnin geçebileceği `$t(res.msg)` gibi satırları listeler. `--remove --sure` yalnızca kodun bir zamanlar kullandığı metinleri siler, sunucunun isteyebileceklerine dokunmaz. Bir metni sunucu veya veritabanı istiyorsa `--keep "errors.*"` ile koru. Önce çalışmanı commit’le, sonra farkı gözden geçir.

`dizelint hardcoded`, `<button>Save</button>` veya `toast.error('Could not save')` gibi doğrudan koda yazılmış metinleri listeler. Kullanıcı bunları hangi dili seçerse seçsin tek dilde görür. Metin dil dosyasında zaten varsa anahtarı sağında yazar. JavaScript, TypeScript, JSX, Vue, Svelte, Astro, Angular, Laravel Blade, Android (Kotlin, Java, XML), Swift ve Flutter dosyalarını okur. `--fix`, anahtarı zaten olan metinlerin yerine aynı dosyadaki çeviri çağrısını yazar. Emin olmadığı yerleri listede bırakır. Önce çalışmanı commit’le, sonra farkı gözden geçir. `"Merhaba $ad"` gibi içinde değer olan metinler `Merhaba {…}` olarak listelenir, bunları elle düzeltmen gerekir. Tarayıcı sayfasındaki **Kodu tara** düğmesi de bu metinleri listeler ve düzeltilmiş kodu ZIP olarak indirtir. Hiç çevirisi olmayan paketler listeye girmez, sonunda adları yazılır. Bir metni gizlemek için aynı satıra veya bir üst satıra `dizelint-ignore` yazan bir yorum ekle. Yeni eklenenleri her pull request’te yakalamak için ayarlardaki `only` listesine `"hardcoded"` ekle ve bir kez `dizelint accept` çalıştır.

Ayarları `dizelint.config.json` dosyasına yazarsan yalnızca `dizelint` komutu yeterli olur. `folders`, `sourceLanguage`, `ignore`, `only`, `syntax`, `baseline` ve `strict` ayarları kullanılabilir. GitHub Action da bu dosyayı okur. Örnek [İngilizce kılavuzda](command-line.md#keep-settings-in-a-file).

İlk denetim başarılı olur. İkinci denetim iki değişken sorunu bulur. Çıkış kodu 0 başarılı denetimi, 1 bulguları, 2 dosya veya kullanım hatasını gösterir. Fazladan anahtarlar yalnızca `--strict` kullanılırsa denetimi başarısız kılar.

`--format github` ile GitHub Actions üzerinde satır açıklamaları oluşturabilirsin. Eski bulguları bir kez `--format json` ile kaydet. Sonraki denetimlerde `--baseline önceki.json` ile yalnızca yeni sorunları gör. Dosya yollarını değiştirme.

`dizelint --against main`, hiçbir ayar dosyası olmadan yalnızca senin dalınla gelen sorunları listeler. `--against HEAD` henüz commit’lemediğin değişikliklere bakar. Çevirisini bekleyen yeni metinler denetimi başarısız kılmaz. `dizelint locales/tr.json` ise yalnızca o dosyayı denetler.

Basit modda `{ad}`, `{{ad}}`, `%s`, `%d`, Python’un `%(ad)s` biçimi ve `{0:N2}` gibi .NET yuvaları değişken sayılır. `<b>` veya `<0>` gibi etiketler kaybolursa uyarı verilir. Kaynakla aynı bırakılmış cümleler uyarı olarak gösterilir. “Email” gibi kısa etiketler ve özel adlar bildirilmez. `_one` ve `_other` gibi çoğul anahtarlar, dosya adından anlaşılan dile göre denetlenir; dil anlaşılamazsa `--locale` kullan. `%50si` gibi ek almış yüzdeler değişken sayılmaz.

Denetim çevirinin anlamını değerlendirmez. ICU çoğul kategorileri dillere göre değişebilir. Araç değişkenleri tüm ileti düzeyinde karşılaştırır. Her dalı ve sonucu uygulamada ayrıca dene.

[MIT lisansı](../LICENSE) · [Katkı rehberi](../CONTRIBUTING.md)

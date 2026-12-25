/**
 * The city of every airport with flights, in English and Arabic, for the boarding passes in the flight results. The names are
 * those of the airport search in the search form (Travelpayouts), and those of places.ts where that list has the city.
 * One city per line: its code and its airports | English | Arabic (left out when there is none).
 */
const TABLE = `
AAA|Anaa|أنا
AAE|Annaba|عنابة
AAL|Aalborg|آلبورغ
AAM|Mala Mala
AAN|Al Ain|العين
AAP SRI|Samarinda|ساماريندا
AAR|Aarhus|آرهوس
AAT|Altay|ألتاي
AAX|Araxa|أراكسيا
AAZ|Quetzaltenango|كويزالتينانجو
ABA|Abakan|أباكان
ABB|Asaba|أسابا
ABC|Albacete|البسيط
ABD|Abadan|عبادان
ABE|Allentown|ألينتاون
ABI|Abilene|أبيلين
ABJ|Abidjan|أبيدجان
ABK|Kabri Dar
ABL|Ambler|أمبلير
ABM|Bamaga|بامجا
ABQ|Albuquerque|ألباكركي
ABR|Aberdeen|أبردين
ABS|Abu Simbel|أبو سمبل السياحية
ABT|Al Bahah|الباحة
ABU|Atambua|أتامبوا
ABV|Abuja|أبوچا
ABX|Albury|ألبوري
ABY|Albany|ألباني
ABZ|Aberdeen|أبردين
ACA|Acapulco|أكابولكو
ACC|Accra|أكرا
ACE|Arrecife|لانزاروت
ACH|Altenrhein|التراهين
ACI|Alderney|آلدرني
ACK|Nantucket|نانتوكيت
ACT|Waco|واكو
ACV|Arcata|أركاتا
ACX|Xingyi|شينجيي
ACY|Atlantic City|اتلانتيك سيتي
ADD|Addis Ababa|أديس أبابا
ADE|Aden|عدن
ADF|Adiyaman|أديامان
ADK|Adak Island|جزيرة أداك
ADL|Adelaide|أديلايد
ADQ|Kodiak|كودياك
ADU|Ardabil|أردبيل
ADZ|San Andres Island|سان أندريس
AEB|Baise|بايس
AER|Adler/Sochi|أدلر / سوشي
AES|Aalesund|آليسوند
AEX|Alexandria|اليكساندريا
AEY|Akureyri|أكوريري
AFA|San Rafael|سان رافائيل
AFL|Alta Floresta|ألتا فلوريستا
AGA|Agadir|أغادير
AGB|Augsburg|آوغسبورغ
AGF|Agen|آجين
AGH|Angelholm/Helsingborg|انجلهولم/هلسنجبورج
AGM|Tasiilaq|تاسيلاك
AGP|Malaga|مالاجا
AGR|Agra|أغرة
AGS|Augusta|أوجوستا
AGT|Ciudad Del Este|سيوداد ديل إيست
AGU|Aguascalientes|أجواسكالينتس
AGX|Agatti Island|جزيرة أجاتي
AHB|Abha|أبها
AHE|Ahe
AHO|Alghero|ألغيرو
AHU|Al Hoceima|الحسيمة
AIA|Alliance|أليانس
AIP|Jalandhar|جلندر
AIR|Aripuana
AIT|Aitutaki|إيتوتاكي
AJA|Ajaccio|أچاكسيو
AJF|Al Jouf|الجوف
AJI|Agri|أجري
AJL|Aizawl|آيزاول
AJN|Anjouan|أنجوان
AJR|Arvidsjaur|أرڤيدچاور
AJU|Aracaju|اركاچو
AKA|Ankang|آنكانغ
AKJ|Asahikawa|أساهيكاوا
AKL|Auckland|أوكلاند
AKN|King Salmon|كينج سالمون
AKR|Akure|اكوري
AKU|Aksu|أكسو
AKX|Aktobe|أكتوبي
AKY|Sittwe|سيتوي
ALA|Almaty
ALB|Albany|ألباني
ALC|Alicante|أليكانتي
ALF|Alta|ألتا
ALG|Algiers|الجزائر العاصمة
ALH|Albany|ألباني
ALO|Waterloo|واترلو
ALP|Aleppo|حلب
ALS|Alamosa|ألاموسا
ALW|Walla Walla|والا والا
ALY|Alexandria|الإسكندرية
AMA|Amarillo|أماريلو
AMD|Ahmedabad|أحمد آباد
AMH|Arba Mintch|آربا مينتش
AMM ADJ|Amman|عمّان
AMQ|Ambon|أمبون
AMS|Amsterdam|أمستردام
ANA|Angama Mara
ANC|Anchorage|أنكوراچ
ANE|Angers|أنجيه
ANF|Antofagasta|أنتوفاجاستا
ANI|Aniak|أنياك
ANK ESB|Ankara|أنقرة
ANR|Antwerp|أنتويرب
ANS|Andahuaylas|انداهوایلاس
ANU|Saint John's|أنتيجوا
ANV|Anvik|أنفيك
ANX|Andenes|أندينز
AOG|Anshan|آنشان
AOH|Lima|ليما
AOI|Ancona|أنكونا
AOJ|Aomori|آوموري
AOK|Karpathos|كارباثوس
AOO|Altoona|ألتونا
AOR|Alor Setar|ألور سيتار
APF|Naples|نيبلز
APL|Nampula|نامبولا
APN|Alpena|ألبينا
APO|Apartado|أبارتادو
APW FGI|Apia|أبيا
AQA|Araraquara|أراراكوارا
AQG|Anqing|أنكينغ
AQI|Qaisumah|القيصومة
AQJ|Aqaba|العقبة
AQP|Arequipa|أريكيبا
ARD|Alor Island|جزيرة ألور
ARH VKV|Arkhangelsk|أرخانچلسك
ARI|Arica|أريكا
ARK|Arusha|أروشا
ARM|Armidale|آرمدال
ART|Watertown|ووترتاون
ARU|Aracatuba|أراكاتوبا
ARW|Arad|أراد
ARX|Aracati|أراكاتي
ASB|Ashgabat|عشق آباد
ASE|Aspen|اسبن
ASF|Astrakhan|أستراخان
ASJ|Amami|أمامي او شيما
ASM|Asmara|أسمرة
ASO|Asosa
ASP|Alice Springs|أليس سبرينغز
ASR|Kayseri|قيصرية
ASU|Asuncion|أسونسيون
ASV|Amboseli
ASW|Aswan|أسوان
ATA|Anta
ATH|Athens|أثينا
ATK|Atqasuk|أتكواسوك
ATL PDK|Atlanta|أتلانتا
ATM|Altamira|التاميرا
ATQ|Amritsar|أمريتسار
ATT|Atmautluak|أتماوتلوك
ATW|Appleton|أبلتون
ATY|Watertown|ووترتاون
ATZ|Asyut|أسيوط
AUA|Oranjestad|أروبا
AUC|Arauca|اراوكا
AUG|Augusta|أوجوستا
AUH|Abu Dhabi|أبوظبي
AUK|Alakanuk|ألاكانوك
AUQ|Atuona|أتونا
AUR|Aurillac|أوريلاك
AUS|Austin|أوستن
AUU|Aurukun
AUW CWA|Wausau|واوسو
AUX|Araguaina|أراجوينا
AVA|Anshun|أنشون
AVL|Asheville|آشڤيل
AVN|Avignon|أفينيون
AVP|Wilkes-Barre|ويلكس بار
AWA|Awassa
AWZ|Ahvaz|الأهواز
AXA|Anguilla|أنجويلا
AXD|Alexandroupolis|أليكساندروبولي
AXL|Alexandria
AXM|Armenia|أرمينيا
AXP|Spring Point|سبرينج بوينت
AXR|Arutua|اروتوا
AXT|Akita|أكيتا
AXU|Axum|أكسوم
AYJ|Ayodhya|أيوديا
AYK|Arkalyk|أركاليك
AYP|Ayacucho|أياكوتشو
AYQ|Ayers Rock|ايرز روك
AYT|Antalya|أنطالية
AZD|Yazd|يزد
AZN|Andijan|أنديچان
AZO|Kalamazoo|كالامازو
AZR|Adrar|أدرار
AZS|El Catey|سامانا
BAH|Manama|المنامة
BAK GYD|Baku|باكو
BAL|Batman|بطمان
BAQ|Barranquilla|بارانكيلا
BAR|Qionghai|كيونغهاي
BAS|Balalae
BAV|Baotou|باوتو
BAX|Barnaul|بارناول
BAY|Baia Mare|بايا ماري
BBA|Balmaceda|بالماسيدا
BBI|Bhubaneswar|بوبانسوار
BBK|Kasane|كاسان
BBN|Bario|باريو
BCD|Bacolod|باكولود
BCI|Barcaldine|باركالدين
BCM|Bacau|باكاو
BCN|Barcelona|برشلونة
BCO|Jinka
BCU|Bauchi
BDA|Bermuda|برمودا
BDB|Bundaberg|بوندابرج
BDD|Badu Island|جزيرة بادو
BDJ|Banjarmasin|بنچارماسين
BDL|Hartford|هارتفورد
BDO KJT|Bandung|باندونج
BDP|Bhadrapur|بهادرابور
BDQ|Vadodara|ڤادودارا
BDS|Brindisi|برينديزي
BDU|Bardufoss|باردوفوس
BEB|Benbecula|بينبيكولا
BEG|Belgrade|بلجراد
BEJ|Tanjung Redep|بيراو
BEK|Bareilly|رائے بریلی ضلع
BEL|Belem|بليم
BEN|Benghazi|بنغازي
BER|Berlin|برلين
BES|Brest|بريست
BET|Bethel|بيثل
BEW|Beira|بيرا
BEY|Beirut|بيروت
BFD|Bradford|برادفورد
BFF|Scottsbluff|سكوتسبلوف
BFJ|Bijie|بيچي
BFL|Bakersfield|بيكرسفيلد
BFN|Bloemfontein|بلومفونتين
BFS BHD|Belfast|بلفاست
BFV|Buri Ram|بوريرام
BFX|Bafoussam
BGA|Bucaramanga|بوكارامانغا
BGC|Braganca|براجانكا
BGF|Bangui|بانجي
BGG|Bingol|بينجول
BGI|Bridgetown|بريدچ تاون
BGM|Binghamton|بينجامتون
BGN|Belaya Gora|بيلايا غورا
BGO|Bergen|برجن
BGR|Bangor|بانجور
BGS|Boguchany|بوغوتشاني
BGW|Baghdad|بغداد
BHB|Bar Harbor|بار هاربور
BHE|Blenheim|بلنهيم
BHH|Bisha|بيشة
BHI|Bahia Blanca|باهيا بلانكا
BHJ|Bhuj|بهوچ
BHK|Bukhara|بخارى
BHM|Birmingham|برمنجهام
BHO|Bhopal|بوبال
BHQ|Broken Hill|بروكن هيل
BHS|Bathurst|باثورست
BHU|Bhavnagar|بهافانجر
BHV|Bahawalpur|بهاوالبور
BHX|Birmingham|برمنغهام
BHY|Beihai|بيهاي
BHZ CNF PLU|Belo Horizonte|بيلو هوريزونتي
BIA|Bastia|باستيا
BIH|Bishop|بيشوب
BIK|Biak|بياك
BIL|Billings|بيلينجز
BIM|Bimini|بيميني
BIO|Bilbao|بيلباو
BIQ|Biarritz|بياريتز
BIR|Biratnagar|بيراتناجار
BIS|Bismarck|بيسمارك
BJA|Bejaia|بجاية
BJB|Bojnord|بجنورد
BJF|Batsfjord|باتسفيورد
BJI|Bemidji|بيميدچي
BJL|Banjul|بانچول
BJM|Bujumbura|بوجومبورا
BJR|Bahir Dar|بحر دار
BJS NAY PEK PKX|Beijing|بكين
BJV|Bodrum|بودروم
BJW|Bajawa|باچوا
BJX|Leon/Guanajuato|ليون/ جواناواتو
BJZ|Badajoz|باداچوز
BKA|Baykit|بايكيت
BKB|Bikaner|بيكانر
BKC|Buckland|باكلاند
BKI|Kota-Kinabalu|كوتا كينابالو
BKK DMK|Bangkok|بانكوك
BKM|Bakalalan|باكيلالان
BKO|Bamako|باماكو
BKQ|Blackall|بلاكاول
BKS|Bengkulu|بنجكولو
BKW|Beckley|بيكلي
BKZ|Bukoba|بوكوبا
BLA|Barcelona|برشلونة
BLB|Balboa|بالبوا
BLE|Borlange|بورلانچ / فالون
BLI|Bellingham|بيلينجهام
BLJ|Batna|باتنة
BLK|Blackpool|بلاكبول
BLL|Billund|بيلوند
BLQ|Bologna|بولونيا
BLR|Bengaluru|بنجالور
BLV|Belleville|بلفيل
BLZ|Blantyre|بلانتاير
BME|Broome|برووم
BMI|Bloomington|بلومنجتون
BMO|Bhamo
BMU|Bima|بيما
BMV|Buon Ma Thuot|بانميتوت
BMW|Bordj Badji Mokhtar|برج باجي مختار
BNA|Nashville|ناشڤيل
BND|Bandar Abbas|بندر عباس
BNE|Brisbane|بريزبان
BNI|Benin City|مدينة بنين
BNK|Ballina|بالينا
BNN|Bronnoysund|برونويسند
BNX|Banja Luka|بانيا لوكا
BOB|Bora Bora|بورا بورا
BOC|Bocas Del Toro|بوكس دي تورو
BOD|Bordeaux|بوردو
BOG|Bogota|بوغوتا
BOH|Bournemouth|بورنموث
BOI|Boise|بويزى
BOJ|Bourgas|بورجاس
BOM NMI|Mumbai|مومباي
BON|Kralendijk|بونير
BOO|Bodo|بودو
BOS PSM|Boston|بوسطن
BOY|Bobo Dioulasso|بوبوديولاسو
BPA|Borongan|بورونغان
BPE|Qinhuangdao|كين هوانغ داو
BPG|Barra Do Garcas
BPL|Bole|بول
BPN|Balikpapan|باليكبابان
BPS|Porto Seguro|بورتو سيجورو
BPT|Beaumont|بيامونت
BPX|Bangda|بانجدا
BQB|Bussellton|بوسلتون
BQG|Bogorodskoye|بوغورودسكوي
BQJ|Batagay|باتاغاي
BQL|Boulia
BQN|Aguadilla|أجواديلا
BQS|Blagoveschensk|بلاجوفيشينسك
BQT|Brest|برست
BQW|Balgo Hills
BRA|Barreiras|باريراس
BRB|Barreirinhas
BRC|San Carlos de Bariloche|سان كارلوس دو باريلوتشي
BRD|Brainerd|برينرد
BRE|Bremen|بريمن
BRG|Balirangen
BRI|Bari|باري
BRL|Burlington|برلنجتون
BRM|Barquisimeto|بركسميتو
BRN|Bern|برن
BRO|Brownsville|براونزڤيل
BRQ|Brno|برنو
BRR|Barra|بارا
BRS|Bristol|بريستول
BRU CRL|Brussels|بروكسل
BRW|Barrow|بارو
BSA|Bossaso|بوصاصو
BSB|Brasilia|برازيليا
BSC|Bahia Solano
BSD|Baoshan|باوشان
BSG|Bata|باتا
BSK|Biskra|بسكرة
BSO|Basco|باسكو
BSR|Basra|البصرة
BSZ|Bishkek|بيشكك
BTC|Batticaloa|باتيكالوا
BTH|Batam|باتام
BTI|Barter Island|بارتر آيلاند
BTJ|Banda Aceh|باندا آتشيه
BTK|Bratsk|براتسك
BTM|Butte|بوتي
BTR|Baton Rouge|باتون روچ
BTS|Bratislava|براتيسلافا
BTU|Bintulu|بينتولو
BTV|Burlington|برلينجتون
BTW|Batu Licin
BTZ|Betong
BUA|Buka|جزيرة بوكا
BUD|Budapest|بودابست
BUE AEP EZE|Buenos Aires|بوينس آيرس
BUF|Buffalo|بوفالو
BUH BBU OTP|Bucharest|بوخارست
BUN|Buenaventura|بوئناونتورا
BUP|Bathinda|بهاتيندا
BUQ|Bulawayo|بولاوايو
BUS|Batumi|باطومى
BUW|Baubau|باو باو
BUZ|Bushehr|بوشهر
BVB|Boa Vista|بوافيستا
BVC|Boa Vista|بوا فيستا
BVE|Brive-La-Gaillarde|بريف لا جايلارد
BVG|Berlevag|بيرليڤاج
BVH|Vilhena|فيلهينا
BVJ|Bovanenkovo
BVS|Breves
BWA|Bhairawa|بهايراوا
BWI|Baltimore|بالتيمور
BWK|Bol|براك
BWN|Bandar Seri Begawan|بندر سري بكاوان
BWT|Burnie|بورني
BWX|Banyuwangi
BXG|Bendigo
BXH|Balkhash
BXU|Butuan|بوتوان
BXY|Baikonur|بايكونور
BYG|Buffalo|بوفالو
BYK|Bouake|بواكي
BYO|Bonito|بونيتو
BZE|Belize City|مدينة بليز
BZG|Bydgoszcz|بيدجوشتس
BZK|Bryansk|بريانسك
BZL|Barisal|باريسال
BZN|Bozeman|بلجراد
BZO|Bolzano|بولسانو
BZR|Beziers|بيزييه
BZV|Brazzaville|برازاڤيل
BZX|Bazhong|باتشونغ
BZY|Beltsy|بلتسي
CAB|Cabinda|كابيندا
CAC|Cascavel|كاسكافيل
CAE|Columbia|كولومبيا
CAG|Cagliari|كالياري
CAH|Ca Mau|كا ماو
CAI CCE SPX|Cairo|القاهرة
CAK|Akron|آكرون
CAL|Campbeltown|كامبلتاون
CAM|Camiri|كاميري
CAN|Guangzhou|غوانغزو
CAP|Cap Haitien|كاب هايتيان
CAT|Cascais|تايرز
CAU|Caruaru|كاروارو
CAW|Campos|كامبوس
CAY|Cayenne|كايين
CAZ|Cobar
CBB|Cochabamba|كوتشابامبا
CBG|Cambridge|كامبريدچ
CBH|Béchar|بشار
CBO|Cotabato|كوتاباتو
CBQ|Calabar|كالابار
CBR|Canberra|كانبرا
CBT|Catumbela|كاتومبيلا
CCC|Cayo Coco|كايو كوكو
CCF|Carcassonne|كاركاسون
CCJ|Kozhikode|كوزيكود
CCK|Cocos Islands|جزر كوكوس
CCP|Concepcion|كونسيبسيون
CCR|Concord|كونكورد
CCS|Caracas|كاراكاس
CCU|Kolkata|كلكتا
CDB|Cold Bay|كولد باي
CDC|Cedar City|سيدار سيتي
CDE|Chengde|شنغد
CDP|Kadapa|کڈپا
CDR|Chadron|تشادرون
CDT|Castellon de la Plana|كاستيون دي لا بلانا
CDV|Cordova|كوردوڤا
CEB|Cebu City|مدينة سيبو
CEC|Crescent City|كريسينت سيتي
CED|Ceduna|سيدينا
CEE|Cherepovets|تشيريبوفيتس
CEG|Chester|تشستر
CEI|Chiang Rai|تشيانج ري
CEK|Chelyabinsk|تشيليابنسك
CEN|Ciudad Obregon|سيوداد أوبريجون
CEQ JCA|Cannes|كان
CEZ|Cortez|كورتيز
CFB|Cabo Frio|كابو فريو
CFE|Clermont-Ferrand|كليرمون فيراند
CFG|Cienfuegos|سينفويغوس
CFK|Chlef|الشلف
CFN|Carrickfinn|دونيجال
CFR|Caen|كاين
CFS|Coffs Harbour|كوفس هاربور
CFU|Kerkyra|كورفو
CGB|Cuiaba|كويابا
CGD|Changde|تاشغند
CGI|Cape Girardeau|كاب جيراردو
CGM|Mambajao|كاميغويين
CGN|Cologne|كولون
CGO|Zhengzhou|شنغتشو
CGP|Chittagong|شيتاجونج
CGQ|Changchun|تشانغتشون
CGR|Campo Grande|كامبو جراند
CGY|Cagayan De Oro|كاجايان دو آورو
CHA|Chattanooga|تشاتانوجا
CHC|Christchurch|كرايست تشرش
CHG|Chaoyang|تشاويانج
CHH|Chachapoyas|شاشابوياس
CHI DPA MDW ORD PWK RFD|Chicago|شيكاجو
CHO|Charlottesville|شارلوتسڤيل
CHQ|Chania|خانية
CHS|Charleston|تشارلستون
CHT|Chatham Island
CHU|Chuathbaluk|تشواثبالوك
CHX|Changuinola
CHY|Choiseul Bay
CIC|Chico|تشيكو
CID|Cedar Rapids|سيدار رابيدز
CIF|Chifeng|تشيفنج
CIH|Changzhi|تشانغ تشى
CIJ|Cobija|كوبيخا
CIT|Shymkent|شيمكنت
CIX JAE|Chiclayo|تشيكلايو
CIY|Comiso|كوميزو
CIZ|Coari|كواري
CJA|Cajamarca|كاخاماركا
CJB|Coimbatore|كويمباتور
CJC|Calama|كالاما
CJJ|Cheongju|تشيونج چو
CJL|Chitral|چترال
CJM|Chumphon|تشومفون
CJN|Pangandaran|بانغانداران
CJS|Ciudad Juarez|سيوداد خواريز
CJU|Jeju|چيچو
CKB|Clarksburg|كلاركسبورج
CKG CQW WSK|Chongqing|تشونغ تشينغ
CKH|Chokurdakh|تشوكورداخ
CKS|Carajas|كراخاس
CKY|Conakry|كوناكري
CKZ|Canakkale|كاناكالي
CLE BKL|Cleveland|كليفلاند
CLJ|Cluj-Napoca|كلوچ
CLL|College Station|كوليچ ستيشن
CLO|Cali|كالي
CLQ|Colima|كوليما
CLT|Charlotte|تشارلوت
CLV|Caldas Novas|كالداس نوفاس
CLY|Calvi|كالفي
CMB|Colombo|كولومبو
CME|Ciudad Del Carmen|سيوداد ديل كارمن
CMF|Chambery|شامبيري
CMG|Corumba|كورومبا
CMH LCK|Columbus|كولومبوس
CMI|Champaign|تشامبين
CMN|Casablanca|الدار البيضاء
CMW|Camaguey|كاماغي
CMX|Hancock|هانكوك
CND|Constanta|كونستانتا
CNJ|Cloncurry|كلونكارى
CNM|Carlsbad|كارلسباد
CNN|Kannur|كانور
CNP|Neerlerit Inaat|إيتوكورتيرمايت
CNQ|Corrientes|كورينتس
CNS|Cairns|كيرنز
CNX|Chiang Mai|تشيانج ماي
CNY|Moab|مواب
COD|Cody|كودي
COH|Cooch Behar
COK|Kochi|كوتشي
COO|Cotonou|كوتونو
COR|Cordoba|قرطبة
COS|Colorado Springs|كولورادو سبرينجز
COU|Columbia|كولومبيا
COV|Mersin|مرسين
CPC|San Martin De Los Andes|سان مارتن دي لوس أندس
CPD|Coober Pedy|كوبر بيدي
CPE|Campeche|كامبتشي
CPH|Copenhagen|كوبنهاغن
CPO|Copiapo|كوبيابو
CPR|Casper|كاسبر
CPT|Cape Town|كيب تاون
CPV|Campina Grande|كامبينا جراند
CPX|Culebra|كوليبرا
CRA|Craiova|كرايوڤا
CRC|Cartago|کارتاگو
CRD|Comodoro Rivadavia|كومودورو ريفادافيا
CRI|Crooked Island|جزيرة كروكد
CRK|City of Angeles|لوزون
CRM|Catarman|كاتارمان
CRP|Corpus Christi|كوربوس كريستي
CRV|Crotone|كروتوني
CRW|Charleston|تشارلستون
CRZ|Turkmenabad
CSG|Columbus|كولومبوس
CSH|Solovetsky
CSK|Cap Skirring
CSX|Changsha|تشانغشا
CSY|Cheboksary|تشيبوكساري
CTA|Catania|قطانيا
CTC|Catamarca|كاتاماركا
CTG|Cartagena|قرطاجنة
CTL|Charleville|تشارليفيل
CTM|Chetumal|شيتومال
CTN|Cooktown|كوكتاون
CTU TFU|Chengdu|تشنغدو
CUC|Cucuta|كوكوتا
CUE|Cuenca|كوينكا
CUF|Cuneo|كونيو
CUK|Caye Caulker|كاي كولكر
CUL|Culiacan|كولياكان
CUN|Cancun|كانكون
CUR|Curacao|كوراساو
CUU|Chihuahua|تشيهواهوا
CUZ|Cusco|كوزكو
CVG LUK|Cincinnati|سينسيناتي
CVM|Ciudad Victoria|سيوداد فيكتوريا
CVN|Clovis|كلوفيس
CVQ|Carnarvon|كارنارفون
CVT|Coventry|كوڤنتري
CVU|Corvo Island|جزيرة كورڤو
CWB|Curitiba|كوريتيبا
CWC|Chernivtsi|تشيرنفتسي
CWL|Cardiff|كارديف
CXB|Cox's Bazar|كوكس بازار
CXI|Christmas Island|جزيرة كريسماس
CXJ|Caxias Do Sul|كاكسياس دو سول
CYA|Les Cayes|دائرة ليس كايس
CYB|Cayman Brac|كايمان براس آيلاند
CYF|Chefornak|تشيفورناك
CYI|Chiayi|تشيايي
CYO|Cayo Largo Del Sur|كايو لارجو دل سور
CYP|Calbayog|كالبايوج
CYS|Cheyenne|شايان
CYX|Cherskiy|تشيرسكي
CYZ|Cauayan|كاوايان
CZH|Corozal|كوروزال
CZL|Constantine|قسنطينة
CZM|Cozumel|كوزوميل
CZR|Chara
CZS|Cruzeiro Do Sul|كروزيرو دو سول
CZU|Corozal|كوروزال
CZX|Changzhou|تشانغزو
DAB|Daytona Beach|دايتونا بيتش
DAC|Dhaka|دكا
DAD|Da Nang|دا نانج
DAM|Damascus|دمشق
DAR|Dar Es Salaam|دار السلام
DAT|Datong|داتونغ
DAU|Daru|دارو
DAV|David|داڤيد
DAX|Dazhou|دازهاو
DAY|Dayton|دايتون
DBB|Dabaa City
DBO|Dubbo|دوبو
DBQ|Dubuque|دوبوك
DBR|Darbhanga|داربهانجا
DBV|Dubrovnik|دوبروڤنيك
DCM|Castres|كاسترى
DCY|Daocheng|داوتشينغ
DDC|Dodge City|دودچ سيتي
DDD|Kudahuvadhoo|کوداهو وادلو
DDG|Dandong|داندونغ
DEA|Dera Ghazi Khan|ديرا غازي خان
DEB|Debrecen|ديبريسين
DEC|Decatur|ديكادور
DED|Dehradun|دهرا دون
DEE|Yuzhno-Kurilsk
DEF|Dezful|دزفول
DEL DXN QAH|Delhi|دلهي
DEM|Dembidollo
DEN APA|Denver|دنفر
DFW ADS AFW DAL|Dallas|دالاس
DGA|Dangriga|دانغريغا
DGE|Mudgee
DGH|Deoghar|دوغار
DGO|Durango|دورانجو
DGT|Dumaguete|دوماجويتي
DHG|Dalnegorsk|دالنيغورسك
DHI|Dhangadhi
DHM|Dharamsala|دارامسالا
DHN|Dothan|دوثان
DIB|Dibrugarh|ديبروجاره
DIE|Antsiranana|أنتسيرانانا
DIG|Diqing|داكينغ
DIK|Dickinson|ديكينسون
DIL|Dili|ديلي
DIN|Dien Bien Phu|دين بيان فو
DIQ|Divinopolis|ديفينوبوليس
DIR|Dire Dawa|دير داوا
DIU|Diu|ديو
DIW|Dikwella|ديكويلا
DIY|Diyarbakir|ديار بكر
DJB|Jambi|چامبي
DJE|Djerba|جربة
DJG|Djanet|جانت
DJJ|Jayapura|چايابورا
DKA|Katsina|كاتسينا
DKR DSS|Dakar|داكار
DKS|Dikson|ديكسون
DLA|Douala|دوالا
DLC|Dalian|داليان
DLE|Dole|دول
DLG|Dillingham|ديلينجهام
DLH|Duluth|دولوث
DLI|Dalat|دالات
DLM|Dalaman|دالامان
DLR|Dalnerechensk|دالنيريتشينسك
DLU|Dali|مدينة دالي
DLZ|Dalanzadgad|دلنزدگد
DMB|Taraz|طاراز
DMD|Doomadgee|دومادجى
DMM|Dammam|الدمام
DMU|Dimapur|ديمابور
DND|Dundee|دندي
DNH|Dunhuang|دونهوانغ
DNK|Dnipro|دنيبر
DNR|Dinard|دينارد
DNZ|Denizli|دنيزلي
DOB|Dobo
DOD|Dodoma|دودوما
DOH|Doha|الدوحة
DOL|Deauville|دوڤيل
DOM DCF|Dominica|دومينيكا
DOU|Dourados|دورادوس
DOY|Dongying|دونغ ينغ
DPL|Dipolog|ديبولوج
DPO|Devonport|دافنبورت
DPS|Bali|بالي
DPT|Deputatsky|ديبوتاتسكيي
DQA|Daqing|داكينغ
DRB|Derby
DRG|Deering|ديرينج
DRK|Drake Bay
DRO|Durango|دورانجو
DRP|Legazpi|ليجازبي
DRS|Dresden|درسدن
DRT|Del Rio|ديل ريو
DRV|Dharavandhoo Island|جزيرة داراڤاندو
DRW|Darwin|داروين
DSA|Doncaster|دونكاستر
DSE|Dessie|ديسي
DSI|Destin|دستين
DSM|Des Moines|دي موين
DSN|Ordos/Dongsheng|دونغ شنغ
DTB|Siborong-Borong
DTM|Dortmund|دورتموند
DTT DET DTW YIP|Detroit|ديترويت
DUB|Dublin|دبلن
DUD|Dunedin|دنيدن
DUE|Dundo|دوندو
DUJ|Du Bois|دوبويس
DUR|Durban|ديربان
DUS NRN|Dusseldorf|دوسلدورف
DUT|Dutch Harbor|دوتش هاربور
DVL|Devils Lake|ديفيلز ليك
DVO|Davao City|داڤاو
DWD|Dawadmi|الدوادمي
DXB DWC|Dubai|دبي
DYG|Dayong|دايونغ
DYR|Anadyr|أنادير
DYU|Dushanbe|دوشانبيه
DZA|Mamoudzou|ديزاودي
DZN|Zhezqazghan|جيزكازغان
EAM|Najran|نجران
EAP BSL MLH|Basel|بازل
EAR|Kearney|كيارني
EAS|San Sebastian|سان سيباستيان
EAT|Wenatchee|وينتاتشي
EAU|Eau Claire|يو كلير
EBA|Rio nell'Elba|جزيرة إلبا
EBB|Entebbe|إنتيبي
EBG|El Bagre|ال باگره
EBH|El Bayadh|البيض
EBJ|Esbjerg|إيسبيرغ
EBL|Erbil|أربيل
EBU|St Etienne|سانت إتيان
ECN|Ercan|إركان
ECP|Panama City|بنما سيتي
EDI|Edinburgh|إدنبرة
EDL|Eldoret|إلدوريت
EDO|Edremit|إدرميت
EDR|Edward River
EEK|Eek|إيك
EFL|Kefallinia|كيفالينيا
EGC|Bergerac|برجراك
EGE|Vail|ڤايل
EGM|Sege|سجي
EGN|Geneina|الجنينة
EGO|Belgorod|بيلجورود
EGS|Egilsstadir|ايجلستادير
EGX|Egegik|إجيجيك
EIN|Eindhoven|آيندهوفن
EIS|Beef Island|جزيرة بيف
EJA|Barrancabermeja|بارانكابيرميخا
EJH|Wedjh|الوجه
EKO|Elko|إلكو
EKS|Shakhtyorsk|شاختيورسك
ELC|Elcho Island|جزيرة إلشو
ELD|El Dorado|إل دورادو
ELF|El Fasher|الفاشر
ELG|El Golea|المنيعة
ELH|North Eleuthera|نورث إلوثيرا
ELI|Elim|إيليم
ELM|Elmira|إلميرا
ELP|El Paso|إل باسو
ELQ|Qassim|القصيم
ELS|East London|إيست لندن
ELU|El Oued|الوادي
EMD|Emerald|إميرالد
EMK|Emmonak|إموناك
EMN|Nema|النعمة
ENA|Kenai|كيناي
ENE|Ende|إندي
ENH|Enshi|إنشي
ENI|El Nido
ENU|Enugu|إنوجو
ENY|Yan'an|يانان
EOI|Eday|إداي
EPA|El Palomar|آيل بالومار
EPR|Esperance|إسبرانس
EQS|Esquel|آيسكويل
ERC|Erzincan|أرزينچان
ERF|Erfurt|إرفورت
ERG|Yerbogachen|ييربوچاكين
ERH|Errachidia|الرشيدية
ERI|Erie|إيري
ERL|Erenhot|إيرن هوت
ERN|Eirunepe|إيرونيبي
ERZ|Erzurum|أرزروم
ESC|Escanaba|إسكانابا
ESD|Eastsound|إيستساوند
ESK AOE|Eskisehir|أسكي شهر
ESL|Elista|إيليستا
ESM|Esmeraldas|إزميرالداز
ESU|Essaouira|الصويرة
ETL|Svetlaya
ETM|Eilat|إيلات
ETR|Santa Rosa|سانتا روزا
ETZ|Metz/Nancy|متز/ نانسي
EUG|Eugene|يوجين
EUN|Laayoune|العيون
EUQ|Antique|آنتيك
EUX|St Eustatius|سانت أوستاتيوس
EVE|Harstad-Narvik|هارستاد - نارڤيك
EVG|Sveg|سڤيج
EVN|Yerevan|يريفان
EVV|Evansville|إيفانسڤيل
EWB|New Bedford|نيو بدفورد
EWN|New Bern|نيوبيرن
EXT|Exeter|إكستر
EYA|Zeya|زييا
EYK|Beloyarsky|بيلويارسكي
EYP|El Yopal|إل يوبال
EYW|Key West|كي ويست
EZS|Elazig|إيلازيج
EZV|Berezovo|بيروزوفو
FAE|Sorvágur|جزر فارو
FAI|Fairbanks|فيربانكس
FAO|Faro|فارو
FAR|Fargo|فارجو
FAT|Fresno|فريسنو
FAV|Fakarava|فاكاراڤا
FAY|Fayetteville|فاييتڤيل
FBD|Faizabad|فايز آباد
FBM|Lubumbashi|لوبومباشي
FCA|Kalispell|كاليسبيل
FDE|Forde|فورديه
FDF|Fort-de-France|فور دو فرانس
FDH|Friedrichshafen|فريدريشسهافن
FEC|Feira De Santana|فييرا دي سانتانا
FEG|Fergana|فرجانة
FEN|Fernando De Noronha|فرناندو دي نورونا
FEZ|Fez|فاس
FIH|Kinshasa|كينشاسا
FIZ|Fitzroy Crossing
FJR|Fujairah|الفجيرة
FKB|Karlsruhe|كارلسروه
FKI|Kisangani|كيسانجاني
FKL|Franklin|فرانكلين
FKQ|Fak Fak|فاك فاك
FKS|Fukushima|فوكوشيما
FLA|Florencia|فلورنسيا
FLL FXE|Fort Lauderdale|فورت لاودردال
FLN|Florianopolis|فلوريانوبوليس
FLO|Florence|فلورنس
FLR|Florence|فلورنسا
FLS|Flinders Island|جزيرة فليندرس
FLW|Flores Island|جزيرة فلوريس
FMA|Formosa|فورموزا
FMI|Kalemie|كاليمي
FMM|Memmingen|ميمينجين
FMN|Farmington|فارمينجتون
FMO|Muenster|مونستر
FMY RSW|Fort Myers|فورت مايرز
FNA|Freetown|فريتاون
FNC|Funchal|فونشال
FNI|Nimes|نيم
FNJ|Pyongyang|بيونجيانج
FNL|Fort Collins|فورت كولنز
FNT|Flint|فلينت
FOC|Fuzhou|فوزهو
FOD|Fort Dodge|فورت دودچ
FOG|Foggia|فودجا
FON|Fortuna|فورتونا‬‏
FOR|Fortaleza|فورتاليزا
FPO|Freeport|فريبورت
FRA HHN|Frankfurt|فرانكفورت
FRD|Friday Harbor|فرايداي هاربور
FRE|Fera Island|جزيرة فيرا
FRL|Forli|فورلي
FRO|Floro|فلورو
FRS|Flores|فلوريس
FRW|Francistown|فرانسیستاون
FSC|Figari|فيجاري
FSD|Sioux Falls|سيوكس فولز
FSM|Fort Smith|فورت سميث
FSP|St Pierre|سان بيير
FSZ|Shizuoka|شيزوكا
FTA|Futuna Island|فوتونا آيلاند
FTE|El Calafate|الكالافات
FTU|Fort Dauphin|فورت داوفين
FUE|Puerto del Rosario|بويرتو ديل روزاريو
FUG|Fuyang|فويانغ
FUJ|Fukue|فوكواى
FUK|Fukuoka|فوكوكا
FUN|Funafuti Atoll|فونافوتي آتول
FUO|Foshan|فوشان
FVM|Fuvahmulah|فوماولا
FWA|Fort Wayne|فورت واين
FYJ|Fuyuan
FYN|Fuyun|محافظة فويون
FYU|Fort Yukon|فورت يوكون
FYV XNA|Fayetteville|فايتفيل
FZL|Fuzuli|فضولي
GAJ|Yamagata|ياماغاتا
GAL|Galena|جالينا
GAM|Gambell|جامبيل
GAN|Gan Island|جزيرة جان
GAO|Guantanamo|جوانتانامو
GAS|Garissa|غاريسا
GAU|Guwahati|جواهاتي
GAY|Gaya|جايا
GBB|Qabala|جابالا
GBE|Gaborone|جابورون
GBI|Kalaburagi|كلبركة
GBJ|Marie Galante
GBT|Gorgan|جرجان
GCC|Gillette|جيليت
GCI|Guernsey|جيرنزي
GCK|Garden City|جاردن سيتي
GCM|Georgetown|جراند كايمان آيلاند
GCN FLG|Grand Canyon|فلاجستاف
GDB|Gondia|جونديا
GDE|Gode/Iddidole|غودي/ إيديدول
GDL|Guadalajara|جوادالاخارا
GDN|Gdansk|جدانسك
GDQ|Gondar|غوندار
GDT|Grand Turk|كوكبرن تاون
GDV|Glendive|جلينديڤ
GDX|Magadan|ماجادان
GDZ|Gelendzik|جيلينچيك
GEG|Spokane|سبوكين
GEL|Santo Angelo
GEO|Georgetown|جورج تاون
GER|Nueva Gerona|نويڤا چيرونا
GES|General Santos|مدينة جنرال سانتوس
GET|Geraldton|جيرالدتون
GEV|Gallivare|جاليفاره
GFF|Griffith|غريفيث
GFK|Grand Forks|جراند فوركس
GFN|Grafton|جرافتون
GGG|Longview|لونغڤيو
GGM|Kakamega|كاكاميجا
GGR|Garoe|غاروي
GGT|George Town|چورچتاون
GGW|Glasgow|جلاسكو
GHA|Ghardaia|غرداية
GHB|Governor's Harbour|جاڤرنر هاربور
GIB|Gibraltar|جبل طارق
GIC|Boigu Island
GIL|Gilgit|جيلجيت
GIS|Gisborne|جيسبورن
GIT|Geita|شهرستان گیتا
GIU|Sigiriya|سيجيريا
GIZ|Jazan|جازان
GJL|Jijel|جيجل
GJT|Grand Junction|غراند جنكشن
GKA|Goroka|جوروكا
GLA PIK|Glasgow|غلاسكو
GLF|Golfito|غولفيتو
GLH|Greenville|جرينڤيل
GLK|Galcaio|جالكعيو
GLN|Guelmim|كلميم
GLT|Gladstone|جلادستون
GLV|Golovin|جولوڤن
GMB|Gambela|غامبيلا
GME|Gomel|جوميل
GMO|Gombe|جومبي
GMR|Totegegie
GMZ|San Sebastian de la Gomera|سان سيباستيان دي لا جوميرا
GND|St. George's|سانت جورجز
GNJ|Ganja|جياندزا
GNM|Guanambi
GNS|Gunungsitoli|غونونجسيتولي
GNV|Gainesville|جينزڤيل
GNY|Golgen|جولجين
GOA|Genoa|جنوة
GOB|Goba
GOH|Nuuk|نوك
GOI GOX|Goa|غوا
GOJ|Nizhniy Novgorod|نيچني نوڤجورود
GOM|Goma|جوما
GOP|Gorakhpur|جوراكبور
GOQ|Golmud|غولمود
GOT|Gothenburg|جوتنبرج
GOU|Garoua|جاروا
GOV|Gove|جوڤ
GOY|Tura
GPA|Patras|باتراس
GPB|Guarapuava
GPI|Guapi|جوابي
GPS|Galapagos Islands|جزر غالاباغوس
GPT|Gulfport|جولفبورت
GRB|Green Bay|جرين باي
GRI|Grand Island|جراند آيلاند
GRJ|George|چورچ
GRO|Girona|جيرونا
GRQ|Groningen|جرونينجدن
GRR|Grand Rapids|جراند رابيدز
GRV|Groznyy|جروزني
GRW|Graciosa Island|جزيرة جراشيوزا
GRX|Granada|غرناطة
GRZ|Graz|جراز
GSI|Grand-Santi|غراند سانتي
GSM|Qeshm|جزيرة قشم
GSO|Greensboro|جرينزبورو
GSP|Greenville|جرينڤيل
GST|Gustavus|جوستافوس
GTE|Groote Eylandt|جزيرة جروت
GTF|Great Falls|جريت فولز
GTO|Gorontalo|جورونتالو
GUA|Guatemala City|مدينة جواتيمالا
GUC|Gunnison|جونيسون
GUM|Hagatna|جوام
GUP|Gallup|غالوب
GUR|Alotau|ألوتاو
GUW|Atyrau|أتيراو
GVA|Geneva|جنيف
GVN|Sovetskaya Gavan|سوفتسكايا غافان
GVR|Governador Valadares|جوفيرنادور فالاداريس
GWD|Gwadar|جوادر
GWL|Gwalior|جواليور
GWT|Westerland|ويسترلاند
GXF|Seiyun|سيئون
GYA|Guayaramerin|جواياراميرين
GYE|Guayaquil|غواياكيل
GYG|Magan
GYN|Goiania|جويانيا
GYS|Guangyuan|غوانغ يوان
GYU|Guyuan|غويوان
GZO|Gizo|جيزو
GZP|Alanya|غازي باشا
GZT|Gaziantep|غازي عنتاب
HAA|Hasvik|هاسڤيك
HAC|Hachijo Jima|هاشيچو-چيما
HAD|Halmstad|هالمستاد
HAH|Moroni|موروني
HAJ|Hannover|هانوفر
HAK|Haikou|هايكو
HAM LBC XFW|Hamburg|هامبورج
HAN|Hanoi|هانوي
HAQ|Hanimaadhoo|هانيمادو
HAR MDT|Harrisburg|ميدلتاون
HAS|Hail|حائل
HAU|Haugesund|هاوجيسند
HAV|Havana|هاڤانا
HBA|Hobart|هوبارت
HBX|Hubli|هوبلي
HCQ|Halls Creek
HCR|Holy Cross|هولي كروس
HDF|Heringsdorf|هيرينجسدورف
HDG|Handan|هاندان
HDM|Hamadan|همدان
HDN|Hayden|هايدن
HDO|Ghaziabad|غازي آباد
HDS|Hoedspruit|هودسبروت
HDY|Hat Yai|هات ياي
HEA|Herat|هراة
HEH|Heho|هيهو
HEK|Heihe|حاياى
HEL|Helsinki|هلسنكي
HER|Heraklion|هيراكليون
HET|Hohhot|هوهوت
HFA|Haifa|حيفا
HFE|Hefei|خفي
HFS|Hagfors|هاجفورس
HFT|Hammerfest|هامرفست
HGA|Hargeisa|هرجيزا
HGD|Hughenden
HGH|Hangzhou|هانغزو
HGI|Itanagar
HGN|Mae Hong Son|ماي هونغ سون
HGO|Korhogo|كورهوجو
HGR|Hagerstown|هاجرستاون
HGU|Mount Hagen|مونت هاجن
HHH|Hilton Head|هيلتون هيد
HHQ|Hua Hin|هواهين
HHR|Hawthorne|هاوثورني
HIA|Huai'an|هوايان
HIB|Hibbing|هيبينج
HID|Horn Island|جزيرة هورن
HIJ|Hiroshima|هيروشيما
HIN|Jinju|چينچو
HIR|Honiara|هونيارا
HIS|Hayman Island
HJJ|Huaihua|هوايهوا
HJR|Khajuraho|خاچوراهو
HKD|Hakodate|هاكودات
HKG|Hong Kong|هونج كونج
HKK|Hokitika|هوكيتيكا
HKN|Hoskins|هوسكينز
HKT|Phuket|فوكيت
HLD|Hailar|هايلار
HLE|Jamestown|جيمس تاون
HLH|Ulanhot|أولانهوت
HLN|Helena|هيلينا
HLZ|Hamilton|هاميلتون
HMA|Khanty-Mansiysk|خانتي-مانسييسك
HMB|Sohag|سوهاج
HME|Hassi Messaoud|حاسي مسعود
HMI|Hami|هامي
HMO|Hermosillo|هرموسيلو
HMV|Hemavan|هيمڤان
HNA|Hanamaki|هاناماكي
HNH|Hoonah|هووناه
HNL|Honolulu|هونولولو
HNM|Hana|هانا
HNS|Haines|هينز
HNY|Hengyang|هينجيانغ
HOB|Hobbs|هوبز
HOF|Hofuf|الهفوف
HOG|Holguin|هولغوين
HOM|Homer|هومير
HON|Huron|هورون
HOR|Horta|هورتا
HOT|Hot Springs|هوت سبرينجز
HOU IAH|Houston|هيوستن
HOV|Orsta-Volda|أورستا - ڤولدا
HOX|Homalin|هومالين
HPA|Ha'Apai|هاباي
HPB|Hooper Bay|هوبر باي
HPG|Shennongjia
HPH|Haiphong|هايفونج
HPN|Westchester County|مقاطعة ويستتشستر
HRB|Harbin|هاربن
HRE|Harare|هراري
HRG|Hurghada|الغردقة
HRI|Hambantota|هامبانتوتا
HRK|Kharkiv|خاركوف
HRL|Harlingen|هارلينجن
HRO|Harrison|هاريسون
HSA|Turkistan|تركستان
HSC|Shaoguan|شاوغوان
HSF|Suifenhe|سويفنهي
HSG|Saga|ساغا
HSL|Huslia|هوسليا
HSN|Zhoushan|زهوشان
HSV|Huntsville|هنتسڤيل
HTA|Chita|شيتا
HTG|Hatanga|رود خاتانگا
HTI|Hamilton Island|جزيرة هامليتون
HTN|Hotan|هوتان
HTS|Huntington|هنغتينجتون
HTT|Mangnai
HTY|Antakya|أنطاكيا
HUE|Humera|حميرا
HUH|Huahine|هواهاين
HUI|Hue|هوي
HUN|Hualien|هوالين
HUS|Hughes|هيوز
HUU|Huanuco|هوانوكو
HUX|Huatulco|هواتلوكو
HUY|Humberside|هامبرسايد
HUZ|Huizhou|هويزو
HVB|Hervey Bay|خليج هيرفي
HVD|Khovd|خوفد
HVG|Honningsvag|هونينجسفاچ
HVN|New Haven|نيو هاڤن
HVR|Havre|هاڤري
HWD|Hayward|هايوارد
HYA|Hyannis|هاينيس
HYD|Hyderabad|حيدر آباد
HYG|Hydaburg|هيدابورج
HYN|Taizhou|تاي زهو
HYS|Hays|هايز
HZA|Heze|هيزي
HZG|Hanzhong|هانتشونغ
HZH|Liping
IAA|Igarka|إيجاركا
IAG|Niagara Falls|نياجارا فولز
IAM|In Amenas|عين أمناس
IAN|Kiana|كيانا
IAO|Del Carmen
IAR|Yaroslavl|ياروسلاڤل
IAS|Iasi|اياسي
IBA|Ibadan|إيبادان
IBE|Ibague|إيباج
IBR|Ibaraki|أوميتامي
IBZ|Ibiza|إبيزا
ICI|Cicia
ICT|Wichita|ويتشيتا
IDA|Idaho Falls|أيداهو فولز
IDR|Indore|إندور
IEG|Zielona Gora|زيلونا جورا
IEV KBP|Kyiv|كييف
IFJ|Isafjordur|إسافچوردور
IFN|Esfahan|أصفهان
IFO|Ivano-Frankovsk|ايفانو-فرانكوفسك
IFP|Bullhead City|بولهيد سيتى
IGA|Inagua|إناجوا
IGD|Igdir|اجدير
IGG|Igiugig|إيچيجج
IGR|Iguazu|إيجوازو
IGT|Magas|ماغاس
IGU|Foz do Iguaçu|إيجواسو فولز
IIL|Ilaam|إيلام
IJK|Izhevsk|إيجيڤسك
IKG|Karakol|كاراكول
IKI|Iki|إكي
IKS|Tiksi|تيكسي
IKT|Irkutsk|إيركوتسك
IKU|Tamchy|تامشي
ILD|Lleida|الجوير
ILE GRK|Killeen|كيلين
ILG|Wilmington|ويلمنغتون
ILI|Iliamna|إيليامنا
ILM|Wilmington|ويلمينجتون
ILO|Iloilo|إيلويلو
ILP|Ile Des Pins|إيل دي بينز
ILR|Ilorin|إلورين
ILY|Islay|إسلاي
IMF|Imphal|امفال
IMP|Imperatriz|امبراتريز
IMT|Iron Mountain|آيرون ماونتن
INA|Inta|إنتا
INB|Independence
INC|Yinchuan|ينشوان
IND|Indianapolis|إنديانابوليس
INF|In Guezzam|عين قزام
INH|Inhambane|إنهامبان
INI|Nis|نيس
INL|International Falls|إنترناشونال فولز
INN|Innsbruck|إنسبروك
INT|Winston-Salem|وينستون-سالم
INU|Nauru Island|ناورو
INV|Inverness|إنفرنيس
INZ|In Salah|عين صالح
IOA|Ioannina|يوانينا
IOM|Isle Of Man|جزيرة مان
IOS|Ilheus|ايهييوس
IPC|Easter Island|إستر آيلاند
IPH|Ipoh|إيبوه
IPI|Ipiales|أيبياليس
IPL|Imperial|إمبريال
IPN|Ipatinga|إيباتينجا
IPT|Williamsport|ويليامزبورت
IPZ|San Isidro de El General
IQM|Qiemo|كيآمو
IQN|Qingyang|كينغيانغ
IQQ|Iquique|ايكويكو
IQT|Iquitos|إكيتوس
IRA|Kirakira|كيراكيرا
IRC|Circle|سرکل
IRG|Lockhart River
IRI|Iringa|إيرينجا
IRJ|La Rioja|لاريوخا
IRK|Kirksville|كيركڤيل
IRM|Igrim|إغريم
IRZ|Santa Isabel Rio Negro
ISA|Mount Isa|جبل إيسا
ISB|Islamabad|إسلام آباد
ISC TSO|Isles of Scilly|جزر سيلي
ISE|Isparta|إسبرطة
ISG|Ishigaki|إيشيجاكي
ISK|Nashik|ناشيك
ISP|Islip|رونكونكوما
IST SAW|Istanbul|إسطنبول
ISU|Sulaimaniyah|السليمانية
ITB|Itaituba
ITH|Ithaca|إثاكا
ITO|Hilo|هيلو
ITU|Iturup
IUE|Niue Island|جزيرة نييوي
IVC|Invercargill|إنفكارجل
IVL|Ivalo|إيڤالو
IVR|Inverell
IWA|Ivanovo|إيڤانوڤو
IWD|Ironwood|أيرونوود
IWJ|Masuda|ماسودا
IWK|Iwakuni|إواكوني
IXA|Agartala|اجرتالا
IXB|Bagdogra|باجدوجرا
IXC|Chandigarh|شانديجار
IXD|Prayagraj|الله آباد
IXE|Mangalore|مانجالور
IXG|Belgaum|بلجوم
IXI|Lilabari|ليلاباري
IXJ|Jammu|چامو
IXK|Keshod
IXL|Leh|لياه
IXM|Madurai|مادوراي
IXP|Pathankot|پٹھان کوٹ
IXR|Ranchi|رانشي
IXS|Silchar|سيلشار
IXU|Aurangabad|أورانج آباد
IXY|Kandla
IXZ|Port Blair|بورت بلير
IYO|Sariosiyo|ساري آسيا
IZM ADB|Izmir|إزمير
IZO|Izumo|إزومو
JAC|Jackson|جاكسون
JAF|Jaffna|جافنا
JAI|Jaipur|چايبور
JAN|Jackson|جاكسون
JAU|Jauja|چاوچا
JAV|Ilulissat|إيلوليسات
JAX|Jacksonville|جاكسونڤيل
JBK|Qitai County|مقاطعة تشيتاى
JBR|Jonesboro|چونزبورو
JCK|Julia Creek
JCU|Ceuta|سبتة
JDF IZA|Juiz de Fora|جويز دي فورا
JDH|Jodhpur|چودبور
JDO|Juazeiro Do Norte|جوازيرو دو نورت
JDZ|Jingdezhen|جينغدتشن
JED|Jeddah|جدة
JEG|Aasiaat|آسيات
JEK|Jeki
JEM|Emeryville|إميريفيلي
JER|Jersey|جيرسي
JFR|Paamiut|باميوت
JGA|Jamnagar|چامناجار
JGB|Jagdalpur
JGD|Jiagedaqi|مقاطعة چياچدكي
JGN|Jiayuguan|جيايوغوان
JGS|Ji'an|جيآن
JHB|Johor Bahru|جوهر بهرو
JHG|Jinghong|چينغ هونغ
JHM|Kapalua|كابالوا
JHS|Sisimiut|سيسيميوت
JHW|Jamestown|چيمستاون
JIB|Djibouti|جيبوتي
JIC|Jinchang|جينشانغ
JIJ|Jijiga|چيچيغا
JIK|Ikaria Island|جزيرة إيكاريا
JIM|Jimma|چيما
JIQ|Qianjiang|كيانچانغ
JIU|Jiujiang|جيوجيانغ
JJD|Jericoacoara
JJG|Jaguaruna
JJM|Meru|ميرو
JJN|Jinjiang|چينچيانغ
JJU|Qaqortoq|كاكورتوك
JKG|Jonkoping|چونكوبينج
JKH|Chios|خيوس
JKL|Kalymnos|كاليمنوس
JKR|Janakpur|چاناكبور
JKT CGK HLP|Jakarta|جاكرتا
JLN|Joplin|چوبلن
JLR|Jabalpur|چبلبور
JMA|Manhuaçu
JMK|Mikonos|ميكونوس
JMS|Jamestown|چيمستاون
JMU|Jiamusi|چياموسى
JNB HLA|Johannesburg|چوهانسبرغ
JNG|Jining|چيننج
JNH|Jiaxing|جياشينغ
JNJ DQM|Duqm
JNS|Narsaq|نارساك
JNU|Juneau|چونو
JNX|Naxos|ناكوس
JNZ|Jinzhou|چينزهو
JOE|Joensuu|جونسو
JOG YIA|Yogyakarta|يوجياكارتا
JOI|Joinville|چوانفيل
JOK|Yoshkar-Ola|يوشكار-أولا
JOS|Jos|چوس
JPA|Joao Pessoa|چواو بيسوا
JPR|Ji-Parana|چي بارانا
JQA|Qaarsut|كارسوت
JQE|Jaque|چاك
JRG|Jharsuguda
JRH|Jorhat|چورهات
JRO|Kilimanjaro|كليمنجارو
JSA|Jaisalmer
JSH|Sitia|سيتيا
JSI|Skiathos|سكياثوس
JSJ|Jiansanjiang
JSR|Jessore|چيسوري
JST|Johnstown|چونستاون
JSU|Maniitsoq|مانيتسوك
JSY|Syros Island|جزيرة سيروس
JTC BAU|Bauru|باورا-اريالفا
JTR|Thira|ثيرا
JTY|Astypalaia Island|أستيباليا
JUB|Juba|چوبا
JUH|Chizhou|شيزهو
JUJ|Jujuy|سان سلفادور دي خوخوي
JUL|Juliaca|چولياكا
JUV|Upernavik|آبرناويك
JUZ|Juzhou|كو زهو
JXA|Jixi|چيكسي
JYV|Jyvaskyla|چايفسكيلا
JZH|Song Pan|سونغ بان‬‏
KAA|Kasama|كاساما
KAC|Kameshli|القامشلي
KAD|Kaduna|كادونا
KAJ|Kajaani|كاچاني
KAL|Kaltag|كالتاج
KAN|Kano|كانو
KAO|Kuusamo|كوسامو
KAW|Kawthaung|كواتهوانج
KAZ|Kau
KBH|Kahama|كاهاما
KBK|Kushinagar|كوشينجار
KBL|Kabul|كابول
KBR|Kota Bharu|كوتا بهرو
KBU|Kotabaru|كوتابارو
KBV|Krabi|كرابي
KCA|Kuqa|كواقا
KCH|Kuching|كوتشينج
KCK|Kirensk|كيرينسك
KCM|Kahramanmaras|كهرمانماراس
KCO|Izmit|قوجه ايلي
KCT|Koggala|كوج جالا
KCZ|Kochi|كوتشي
KDH|Kandahar|قندهار
KDI|Kendari|كنداري
KDL|Kardla|كاردلا
KDU|Skardu|سكاردو
KDV|Kandavu|كانداڤو
KDZ|Kandy|كاندي
KEJ|Kemerovo|كيميروڤو
KEM|Kemi|كيمي/ تورنيو
KEO|Odienne
KEP|Nepalganj|نيبالجانچ
KER|Kerman|كرمان
KET|Kengtung|كنج تونج
KEU|Keekorok|محمية ماساي مارا الوطنية
KFS|Kastamonu|قسطمونة
KFZ|Kukes|كوكس
KGC|Kingscote|كينجسكوت
KGD|Kaliningrad|كالينينجراد
KGE|Kaghau
KGF|Karagandy|كاراجاندا
KGI|Kalgoorlie|كالجورلي
KGL|Kigali|كيجالي
KGP|Kogalym|كوجاليم
KGS|Kos|كوس
KGT|Kangding|كانغ  دينغ
KGX|Grayling|جرايلينج
KHG|Kashgar|كاشي
KHH|Kaohsiung|كاوهسيونج
KHI|Karachi|كراتشي
KHN|Nanchang|نانشانغ
KHS|Khasab|خصب
KHT|Khost|خوست
KHV|Khabarovsk|خاباروڤسك
KHZ|Kauehi|كاوهي
KID|Kristianstad|كريستيانستاد
KIE|Kieta|کئیتا
KIH|Kish|جزيرة كيش
KIJ|Niigata|نيجاتا
KIK|Kirkuk|كركوك
KIM|Kimberley|كيمبرلي
KIN|Kingston|كينغستون
KIR|Kerry County|مقاطعة كري
KIS|Kisumu|كيسومو
KIT|Kithira|كيثيرا
KIY|Kilwa Masoko|كيلوا ماسوكو
KJA KCY|Krasnoyarsk|كراسنويارسك
KJH|Kaili
KJI|Burqin|بيورچين
KKA|Koyuk|كويوك
KKC|Khon Kaen|كون كاين
KKE|Kerikeri|كيري كيري
KKH|Kongiganak|كونجيجانك
KKJ|Kitakyushu|كيتاكيوشو
KKN|Kirkenes|كيركينز
KKQ|Krasnoselkup
KKR|Kaukura Atoll|كاوكورا أتول
KKX|Kikaiga Shima|کیکای‌جیما
KLB|Kalabo|كالابو
KLF|Kaluga|كالوغا
KLG|Kalskag|كالسكاج
KLH|Kolhapur|كولهابور
KLO|Kalibo|كاليبو
KLP|Kuala Pembuang
KLR|Kalmar|كالمار
KLU|Klagenfurt|كلاجنفورت
KLV|Karlovy Vary|كارلوڤي ڤاري
KLW|Klawock|كلاووك
KLX|Kalamata|كالاماتا
KME|Kamembe
KMG|Kunming|كونمينغ
KMI|Miyazaki|ميازاكي
KMJ|Kumamoto|كوماموتو
KMQ|Komatsu|كوماتسو
KMS|Kumasi|كوماسي
KMU|Kismayo|كيسمايو
KMV|Kalemyo|كاليميو
KMW|Kostroma|كوستروما
KNA|Vina del Mar
KNG|Kaimana|كايمانا
KNH|Kinmen|كينمن
KNK|Kakhonak|كوكهانوك
KNS|King Island|جزيرة كينج
KNU|Kanpur|كانبور
KNX|Kununurra|كونونورا
KNY|Kodinsk|كودينسك
KOA|Kailua-Kona|كايلوا-كونا
KOE|Kupang|كوبانغ
KOI|Kirkwall|كيركوال
KOJ|Kagoshima|كاغوشيما
KOK|Kokkola|كوكولا/ بيتارسارى
KOP|Nakhon Phanom|ناكون فانوم
KOS|Sihanoukville|سيهانوكڤيل
KOT|Kotlik|كوتليك
KOV|Kokshetau|كوكشيتو
KOW|Ganzhou|جانزهو
KPO|Pohang|بوهانج
KPW|Keperveyem|كيبرڤييم
KQH|Ajmer|أجمير
KQT|Kurgon-Tyube|كورجان تيب
KRB|Karumba|كارومبا
KRF|Kramfors|كرامفورس
KRK|Krakow|كراكوف
KRL|Korla|كورلا
KRN|Kiruna|كيرونا
KRO|Kurgan|كورجان
KRP|Karup|كاروب
KRR|Krasnodar|كراسنودار
KRS|Kristiansand|كريستيانساند
KRT|Khartoum|الخرطوم
KRV|Severo-Kurilsk|سفيرو-كوريلسك
KRW|Turkmenbashi|تركمانباشي
KRY|Karamay|كاراماي
KSA|Kosrae|كوسراى
KSC|Kosice|كوشيتسه
KSD|Karlstad|كارلستاد
KSE|Kasese|كاسيس
KSF|Kassel|كاسل
KSH|Kermanshah|كرمانشاه
KSJ|Kasos Island|جزيرة كاسوس
KSL|Kassala|كسلا
KSM|Saint Mary's|سانت ماري
KSN|Kostanay|كوستاناي
KSO|Kastoria|كاستوريا
KSQ|Qarshi|كارشي
KSU|Kristiansund|كريستيانسوند
KSY|Kars|كارس
KSZ|Kotlas|كوتلاس
KTA|Karratha|كاراثا
KTD|Kitadaito|كيتادايتو
KTE|Kerteh|كيرتيه
KTG|Ketapang|كيتابانج
KTJ|Kichwa Tembo
KTL|Kitale|كيتالي
KTM|Kathmandu|كاتماندو
KTN|Ketchikan|كيتشيكان
KTR|Katherine
KTS|Teller Mission|تيلر ميشن
KTT|Kittila|كيتيلا
KTW|Katowice|كاتوفيسه
KUA|Kuantan|كوانتان
KUD|Kudat|كودات
KUF|Samara|سامارا
KUH|Kushiro|كوشيرو
KUK|Kasigluk|كاسيجلوك
KUL SZB|Kuala Lumpur|كوالالمبور
KUM|Yakushima|ياكوشيما‬‏
KUN|Kaunas|كاوناس
KUO|Kuopio|كووبيو
KUS|Kulusuk|كولوسوك
KUT|Kutaisi|كوتايسي
KUU|Bhuntar Kullu|كولو
KUV|Gunsan|جونسان
KUZ|Kuummiit
KVA|Kavala|كاڤالا
KVG|Kavieng|كاڤينج
KVK|Kirovsk|كيروڤسك
KVL|Kivalina|كيڤالينا
KVM|Markovo
KVO|Kraljevo|كرالييفو
KVR|Kavalerovo|كافاليروفو
KVX|Kirov|كيروڤ
KWA|Kwajalein|كواچالين
KWE|Guiyang|غوي يانغ
KWG|Kryvyi Rih|كريفي ريه
KWI|Kuwait City|مدينة الكويت
KWJ|Gwangju|جوانغچو
KWK|Kwigillingok|كويجيلينجوك
KWL|Guilin|غويلين
KWM|Kowanyama
KWN|Quinhagak|كوينهاجاك
KWT|Kwethluk|كويثلوك
KXK|Komsomolsk-on-Amur|كومسومولسك-نا-أموري
KYA|Konya|قونية
KYP|Kyaukpyu|كياوبيو
KYU|Koyukuk|كويوكوك
KYZ|Kyzyl|كيزيل
KZI|Kozani|كوزاني
KZN|Kazan|كازان
KZO|Kzyl-Orda|كيزيل-اوردا
KZR|Kutahya|كوتاهية
KZS|Kastelorizo|كاستيلوريزو
LAD NBJ|Luanda|لواندا
LAE|Lae|لاي
LAF|Lafayette|لافاييت
LAH|Labuha|لابوا
LAI|Lannion|لانيون
LAJ|Lages|لاجيس
LAL|Lakeland|ليكلاند
LAN|Lansing|لانسنج
LAO|Laoag|لاواج
LAP|La Paz|لاباز
LAQ|Al Bayda|البيضاء
LAR|Laramie|لارامي
LAS|Las Vegas|لاس فيغاس
LAU|Lamu|لامو
LAW|Lawton|لوتون
LAX BUR SNA VNY|Los Angeles|لوس أنجلوس
LBA|Leeds|ليدز
LBB|Lubbock|لوبوك
LBD|Khujand|خوجاند
LBE|Latrobe|لاتروب
LBF|North Platte|نورث بلات
LBJ|Labuan Bajo|لابوان باچو
LBL|Liberal|ليبرال
LBP|Long Banga
LBR|Labrea|لابري
LBS|Labasa|لاباسا
LBU|Labuan|لابوان
LBV|Libreville|ليبرڤيل
LCA|Larnaca|لارنكا
LCE|La Ceiba|لا سيبا
LCG|La Coruna|لا كورونيا
LCH|Lake Charles|ليك تشارلز
LCJ|Lodz|لودج
LCR|La Chorrera
LCX|Longyan|لونغيان
LDB|Londrina|لوندرينا
LDE|Lourdes|لورديه
LDG|Leshukonskoye
LDH|Lord Howe Island|جزيرة لورد هاو
LDS|Yichun|ييتشون
LDU|Lahad Datu|لحاد داتو
LDY|Derry|ديري
LDZ|Londolozi|لندولوزي
LEA|Learmonth|ليامنث
LEB|Lebanon|ليبانون
LEC|Lencois|لينكويس
LED|Saint Petersburg|سانت بطرسبرج
LEI|Almeria|ألمريا
LEJ|Leipzig/Halle|لايبزيج
LEN|Leon|ليون
LET|Leticia|ليتيسيا
LEU|Seo de Urgel|لا سيو دي أورغل
LEX|Lexington|ليكسينجتون
LFM|Lamerd|لامرد
LFQ|Linfen|لينفن
LFR|La Fria|لا فريا
LFT|Lafayette|لافاييت
LFW|Lome|لومي
LGB|Long Beach|لونج بيتش
LGG|Liege|لييج
LGI|Deadmans Cay|ديدمانز كاي
LGK|Langkawi|لانكاوي
LGL|Long Lellang
LGQ|Lago Agrio|لاغو أغريو
LHE|Lahore|لاهور
LHN|Linhares|ليناريس
LHW|Lanzhou|لانزاو
LIF|Lifou|ليفو
LIG|Limoges|ليموج
LIH|Kauai Island|كاواي آيلاند
LIL|Lille|ليل
LIM|Lima|ليما
LIO|Limon|ليمون
LIR|Liberia|ليبيريا
LIS|Lisbon|لشبونه
LIT|Little Rock|ليتل روك
LIW|Loikaw|لويكاو
LJG|Lijiang|ليچيانج
LJU|Ljubljana|ليوبيانا
LKA|Larantuka|لارانتوكا
LKB|Lakeba|لاكيبا
LKH|Long Akah|لونغ أكاه
LKL|Lakselv|لاكسلڤ
LKN|Leknes|ليكنه
LKO|Lucknow|لكناو
LKY|Lake Manyara|بحيرة مانيارا
LLA|Lulea|لوليا
LLB|Libo|مدينة ليبو
LLF|Yongzhou|يونغزهو
LLI|Lalibela|لاليبيلا
LLK|Lankaran|لنكران
LLV|Lyuliang|لوليانغ
LLW|Lilongwe|ليلونجوي
LMC|La Macarena
LMM|Los Mochis|لوس موتشيس
LMN|Limbang|ليمبانج
LMP|Lampedusa|لامبيدوسا
LMT|Klamath Falls|كلاماث فالز
LMU|Jemaja Island
LNJ|Lincang
LNK|Lincoln|لنكولن
LNL|Longnan|لوغنان
LNS|Lancaster|لانكستر
LNV|Lihir Island
LNY|Lanai|لاناي
LNZ|Linz|لينز
LOE|Loei|لويي
LOH|Loja|لوخا
LOK|Lodwar|لودوار
LON LCY LGW LHR LTN SEN STN|London|لندن
LOO|Laghouat|الأغواط
LOP|Praya|برايا
LOS|Lagos|لاغوس
LPA|Las Palmas|لاس بالماس
LPB|La Paz|لاباز
LPI|Linkoping|لينكوبنج
LPK|Lipetsk|ليبيتسك
LPL|Liverpool|ليفربول
LPQ|Luang Prabang|لوانغ برابانغ
LPT|Lampang|لامبانج
LPX|Liepaja|ليبايا
LPY|Le Puy|لو بوي
LQM|Puerto Leguizamo
LRD|Laredo|لاريدو
LRE|Longreach|لونجريتش
LRH|La Rochelle|لا روشيل
LRM|La Romana|لارومانا
LRR|Lar|لار
LRS|Leros|ليروس
LRT|Lorient|لوريان
LRU|Las Cruces|لاس كروسيس
LSC|La Serena|لا سيرينا
LSE|La Crosse|لاكروس
LSP|Las Piedras|لاس بيدراس
LSS|Terre-de-Haut
LST|Launceston|لونسيستون
LSW|Lhoksumawe|لوكسوماوي
LSY|Lismore|ليزمور
LTI|Altai|آلتای
LTO|Loreto|لوريتو
LTX|Latacunga|لاتاكونغا
LUA|Lukla
LUD|Luderitz|لودريتز
LUG|Lugano|لوجانو
LUH|Ludhiana|لوديانا
LUL PIB|Laurel|لارل
LUM|Mangshi|مانغاشي
LUN|Lusaka|لوساكا
LUO|Luena|لونا
LUQ|San Luis|سان لويس
LUV|Langgur|لانجور
LUW|Luwuk|لو ووك
LUX|Luxembourg|لوكسمبورغ
LUZ|Lublin|سفيدنيك
LVI|Livingstone|ليفينجستون
LWB|Lewisburg|لويسبرج
LWE|Lewoleba
LWN|Gyumri|جيومري
LWO|Lviv|لڤيڤ
LWS|Lewiston|لويستون
LWY|Lawas|لاواس
LXA|Lhasa|لاسا
LXG|Luang Namtha|لوانغ نامثا
LXR|Luxor|الأقصر
LXS|Limnos|ليمنوس
LYA|Luoyang|لويانغ
LYB|Little Cayman|ليتل كايمان
LYC|Lycksele|لايكسيل
LYG|Lianyungang|ليانيون جانغ
LYH|Lynchburg|لينشبرج
LYI|Linyi|ليني
LYP|Faisalabad|فيصل آباد
LYR|Longyearbyen|لونجيربين
LYS GNB|Lyon|ليون
LZC|Lazaro Cardenas|لزارو كارديناس
LZH|Liuzhou|ليوزهو
LZN|Nangan|نانجان
LZO|Luzhou|لوزهاو
LZY|Nyingchi|نينغتشى
MAA|Chennai|تشيناي
MAB|Maraba|مارابا
MAD|Madrid|مدريد
MAF|Midland|مدلاند
MAG|Madang|مادانج
MAH|Menorca|منوركا
MAJ|Majuro|ماچورو
MAM|Matamoros|ماتاموروس
MAN|Manchester|مانشستر
MAO|Manaus|ماناوس
MAQ|Mae Sot|ماى سوت
MAR|Maracaibo|ماراكايبو
MAS|Manus Island|جزيرة مانوس
MAU|Maupiti
MAZ|Mayaguez|ماياجيز
MBA|Mombasa|مومباسا
MBD|Mmabatho|مماباثو
MBE|Monbetsu|مونبيتسو
MBI|Mbeya|مبيا
MBJ|Montego Bay|مونتيغو باي
MBL|Manistee|مانيستي
MBS|Saginaw|ساجيناو
MBT|Masbate|ماسبات
MBX|Maribor|ماريبور
MBZ|Maues
MCE|Merced|ميرسيد
MCG|McGrath|ماكجراث
MCK|McCook|ماكوك
MCM|Monte Carlo|مونت كارلو
MCP|Macapa|ماكابا
MCT|Muscat|مسقط
MCV|Mcarthur River|مكارثر ريفر
MCW|Mason City|ماسون سيتي
MCX|Makhachkala|ماخاك كالا
MCY|Sunshine Coast|سانشين كوست
MCZ|Maceio|ماسيو
MDC|Manado|مانادو
MDE EOH|Medellin|ميديلين
MDG|Mudanjiang|مودانچيانغ
MDI|Makurdi
MDL|Mandalay|ماندالاي
MDQ|Mar Del Plata|مار ديل بلاتا
MDU|Mendi|مندي
MDZ|Mendoza|مندوزا
MEC|Manta|مانتا
MED|Madinah|المدينة المنورة
MEE|Mare|مار
MEH|Mehamn|ميهامن
MEI|Meridian|ميريديان
MEL AVV MEB|Melbourne|ملبورن
MEM|Memphis|ممفيس
MEQ|Meulaboh|ميولابوه
MES KNO|Medan|كوالا نامو
MEU|Monte Dourado
MEX NLU TLC|Mexico City|مدينة مكسيكو
MFA|Mafia|جزيرة مافيا
MFE|McAllen|ماكالين
MFK|Matsu|ماتسو
MFM|Macau|ماكاو
MFR|Medford|ميدفورد
MFU|Mfuwe
MGA|Managua|ماناجوا
MGB|Mount Gambier|مونت جامبير
MGF|Maringa|مارينجا
MGH|Margate|مارجيت
MGM|Montgomery|مونتجومري
MGQ|Mogadishu|مقديشو
MGT|Milingimbi
MGW|Morgantown|مورجانتاون
MGZ|Myeik|ماييك
MHD|Mashhad|مشهد
MHG|Mannheim|مانهايم
MHH|Marsh Harbour|مارش هاربر
MHK|Manhattan|مانهاتن
MHQ|Mariehamn|ماريهامن
MHT|Manchester|مانشستر
MHV|Mojave
MIA OPF|Miami|ميامي
MID|Merida|ميريدا
MIG|Mianyang|ميان يانغ
MII|Marilia|ماريليا
MIL BGY LIN MXP|Milan|ميلانو
MIM|Merimbula|ميريمبولا
MIR|Monastir|المنستير
MIU|Maiduguri|مايدوغوري
MJC|Man
MJF|Mosjoen|موسچوين
MJI TIP|Tripoli|طرابلس
MJK|Monkey Mia
MJM|Mbuji-Mayi|مبوجي-مايي
MJN|Mahajanga|ماجنكا
MJT|Mytilene|ميتيلين
MJU|Mamuju|ماموچو
MJY|Motygino
MJZ|Mirnyj|ميرنيچ
MKC MCI|Kansas City|كانساس سيتي
MKE|Milwaukee|ميلواكي
MKG|Muskegon|مسكيجون
MKK|Hoolehua|هوليهوا
MKL|Jackson|چاكسون
MKM|Mukah|موكه
MKP|Makemo
MKQ|Merauke|ميروكي
MKW|Manokwari|مانوكواري
MKY|Mackay|ماكاي
MKZ|Malacca|ملاكا
MLA|Malta|مالطا
MLB|Melbourne|ملبورن
MLE|Malé|ماليه
MLG|Malang|مالانج
MLI|Moline|مولين
MLL|Marshall|مارشال
MLM|Morelia|موريليا
MLN|Melilla|مليليه
MLO|Milos|ميلوس
MLU|Monroe|مونرو
MLW ROB|Monrovia|مونروڤيا
MLX|Malatya|ملاطية
MMA MMX|Malmo|مالمو
MMB|Memanbetsu|ميمانبيتسو
MMD|Minami Daito|جزيرة ميناميدايتو
MME|Teesside|دورهام تيز فالي
MMH|Mammoth Lakes|ماموث لاكيس
MMJ|Matsumoto|ماتسوموتو
MMK|Murmansk|مورمانسك
MMU|Morristown|موريستاون
MMY|Miyakojima|مياكو
MNC|Nacala
MNG|Maningrida|مانينجريدا
MNI|Montserrat|مونتسرات
MNL|Manila|مانيلا
MNS|Mansa|مانسا
MNX|Manicore
MOB BFM|Mobile|موبيل
MOC|Montes Claros|مونتيس كلاروس
MOD|Modesto|موديستو
MOF|Maumere|موميري
MOK|Muynak
MOL|Molde|مولده
MOQ|Morondava|مورونداڤا
MOT|Minot|مينوت
MOU|Mountain Village|مونتين فيليدچ
MOV|Moranbah|مورانباه
MOW DME SVO VKO ZIA|Moscow|موسكو
MOZ|Moorea|موريا
MPA|Mpacha
MPH|Caticlan|كاتيكلان
MPL|Montpellier|مونبلييه
MPM|Maputo|مابوتو
MPN|Mount Pleasant|ماونت بليزنت
MPV|Montpelier|مونبلييه
MQF|Magnitogorsk|ماجنيتوجورسك
MQJ|Khonuu|خونو
MQL|Mildura|ميلدورا
MQM|Mardin|ماردين
MQN|Mo I Rana|مو أي رانا
MQT|Marquette|ماركويت
MQX|Makale|ماكالي
MRA|Misurata|مصراتة
MRE|Maasai Mara|مارا لودچز
MRS|Marseille|مارسيليا
MRU|Mauritius|موريشيوس
MRV|Mineralnye Vody|مينرالني ڤودي
MRX|Bandar Mahshahr|بندر ماهشار
MRY|Monterey|مونتيري
MRZ|Moree|موري
MSH|Masirah
MSJ|Misawa|ميساوا
MSL|Muscle Shoals|مسل شولس
MSN|Madison|ماديسون
MSO|Missoula|ميسولا
MSP FCM STP|Minneapolis|منيابولس
MSQ|Minsk|مينسك
MSR|Mus|موس
MSS|Massena|ماسينا
MST|Maastricht|ماستريكت
MSU|Maseru|ماصيرو
MSY NEW|New Orleans|نيو أورلينز
MSZ|Namibe|ناميبي
MTB|Monte Libano
MTJ|Montrose|مونتروز
MTR|Monteria|مونتيريا
MTS SHO|Manzini|منزيني
MTT|Minatitlan|ميناتيتلان
MTY|Monterrey|مونتيري
MUA|Munda|موندا
MUB|Maun|ماون
MUC|Munich|ميونخ
MUE|Kamuela|وايميا
MUH|Mersa Matruh|مرسى مطروح
MUN|Maturin|ماتورين
MUR|Marudi|مارودي
MUX|Multan|مولتان
MUZ|Musoma|موسوما
MVB|Franceville|فرانسفيل
MVD|Montevideo|مونتفيدو
MVE|Montevideo|مونتفيدو
MVF|Mossoro
MVP|Mitu
MVQ|Mogilev|موجيلوف
MVR|Maroua|مروة
MVY|Martha's Vineyard|مارثاز فينيارد
MWA|Marion|ماريون
MWX|Muan|جوانغچو
MWZ|Mwanza|موانزا
MXH|Moro|مورو
MXJ|Minna
MXL|Mexicali|مكسيكالي
MXV|Moron|مورون
MXX|Mora|مورا
MXZ|Meixian|مي چيان
MYA|Moruya|موريويا
MYD|Malindi|ماليندي
MYG|Mayaguana|ماياجوانا
MYI|Murray Island
MYJ|Matsuyama|ماتسوياما
MYP|Mary|مارى
MYQ|Mysore|مايسور
MYR|Myrtle Beach|ميرتل بيتش
MYT|Myitkyina|ميتكينا
MYU|Mekoryuk|ميكوريوك
MYW|Mtwara|متوارا
MYY|Miri|ميري
MZG|Makung|ماكونج
MZH|Merzifon|ميرزيفون
MZL|Manizales|مانيزاليس
MZO|Manzanillo|مانزانيلو
MZR|Mazar-i-sharif|مزار شريف
MZT|Mazatlan|مازاتلان
MZV|Mulu|مولو
MZW|Mechria|المشرية
NAA|Narrabri
NAG|Nagpur|ناجبور
NAH|Naha
NAJ|Nakhichevan|ناخيشيفان
NAL|Nalchik|نالتشيك
NAM|Namlea
NAN|Nadi|نادي
NAO|Nanchong|نانشونج
NAP|Naples|نابولي
NAQ|Qaanaaq|كاناك
NAS|Nassau|ناساو
NAT|Natal|ناتال
NAV|Nevsehir|نوشهر
NAW|Narathiwat|ناراتيوات
NBC|Naberezhnye Chelny|نابريزني تشيلني
NBE|Enfidha|النفيضة
NBO WIL|Nairobi|نيروبي
NBS|Baishan|بايشان
NBX|Nabire
NCE|Nice|نيس
NCL|Newcastle|نيوكاسل
NCS|Newcastle|نيوكاسل
NCU|Nukus|نوكوس
NDB|Nouadhibou|نواديبو
NDC|Nanded|نانديد
NDG|Qiqihar|كيكيهار
NDJ|N'Djamena|انچمينا
NDR|Nador|الناظور
NEI|Terney
NEK|Nekemte
NER|Neryungri|نرييونجري
NEU|Sam Neua
NEV|Nevis|نيفيس
NGB|Ningbo|نينغبو
NGE|Ngaoundere
NGK|Nogliki|نوجليكي
NGL|Ngala|نجالا
NGO NKM|Nagoya|ناجويا
NGQ|Shiquanhe
NGS|Nagasaki|ناجاساكي
NHA CXR|Nha Trang|نها ترانج
NHV|Nuku Hiva|نوكو هيڤا
NIF|Nifty|نيفتى
NIM|Niamey|نيامي
NJC|Nizhnevartovsk|نيجنفارتوفسك
NJF|Al-Najaf|النجف
NKC|Nouakchott|نواكشوط
NKG|Nanjing|نانچينغ
NKT|Cizre|شيرناك
NLA|Ndola|ندولا
NLD|Nuevo Laredo|نويڤو لاريدو
NLI|Nikolayevsk-na-Amure|نيكولايفسك-نا-أمور
NLK|Norfolk Island|جزيرة نورفولك
NLP MQP|Nelspruit|نيلسبرويت
NLT|Xinyuan|شينيوان
NLV|Mykolaiv|ميكولايف
NMA|Namangan|نمنكان
NME|Nightmute|نيتموت
NMF|Maafaru
NNB|Santa Ana|سانتا آنا
NNG|Nanning|نانينغ
NNM|Naryan-Mar|ناريان مار
NNT|Nan|نان
NNY|Nanyang|نانيانج
NOB|Nosara Beach
NOC|Knock|نوك
NOJ|Noyabrsk|نويابرسك
NOP|Sinop|سينوب
NOS|Nossi-Be|نوصيبي
NOU GEA|Noumea|نوميا
NOV|Huambo|هوامبو
NOZ|Novokuznetsk|نوفوكوزنتس
NPE|Napier|نابيير
NPL|New Plymouth|نيو بلايموث
NQN|Neuquen|نيوكوين
NQT EMA|Nottingham|ليسترشير
NQU|Nuqui
NQY|Newquay|نيوكواي
NQZ|Astana|أستانة
NRK|Norrkoping|نوركوبينج
NRL|North Ronaldsay|نورث رونالدساي
NSH|Now Shahr|نوشهر
NSK|Norilsk|نوريلسك
NSN|Nelson|نيلسون
NSR|Sao Raimundo Nonato
NST|Nakhon Si Thammarat|ناكون سي تامارات
NTB|Notodden|نوتودن
NTC|Santa Carolina|سانتا کارولینا
NTE|Nantes|نانت
NTG|Nantong|نانتونج
NTL|Newcastle|نيوكاسل
NTN|Normanton|نورمانتون
NTQ|Wajima|واجيما
NTX|Natuna Ranai|جزر ناتونا
NTY|Sun City|صن سيتي
NUE|Nuremberg|نورنبرج
NUF|Hatton
NUI|Nuiqsut|نويكوسوت
NUL|Nulato|نولاتو
NUM|Neom|نيوم
NUS|Norsup|نورسوب
NUX|Novy Urengoy|نوڤي اورنجاي
NVA|Neiva|نيفا
NVI|Navoi|ناڤوي
NVT|Navegantes|نافيجانتس
NWI|Norwich|نورتش
NYA|Nyagan|نياغان
NYC EWR JFK LGA|New York|نيويورك
NYK|Nanyuki|نانیوکی
NYM|Nadym|ناديم
NYR|Nyurba|نيوربا
NYT|Naypyidaw|نايبيداو
NYU|Nyaung-u|نياونج-يو
NZC|Nazca|نازكا
NZG|Nizhneangarsk
NZH|Manzhouli|مانزهولي
NZL|Zhalantun|زالانتون
OAG|Orange|أورانچ
OAJ|Jacksonville|جاكسونڤيل
OAK|Oakland|أوكلاند
OAL|Cacoal|كاكوال
OAX|Oaxaca|أوخاكا
OBO|Obihiro|أوبيهيرو
OBU|Kobuk|كوبوك
OCC|Coca|كوكا
OCJ|Ocho Rios|أوتشو ريوس
ODB|Cordoba|قرطبة
ODN|Long Seridan|لونج سريدان
ODO|Bodaybo|بودايبو
ODS|Odesa|أوديسا
ODY|Muang Xay|أودومكاي
OER|Ornskoldsvik|أورنسكولدسفيك
OGD|Ogden|أوغدن
OGG|Kahului|كاهولوي
OGL|Georgetown|جورج تاون
OGN|Yonaguni Jima|يوناجوني
OGS|Ogdensburg|أوجدينسبورج
OGU|Ordu|أردو
OGX|Ouargla|ورقلة
OGZ|Vladikavkaz|ڤلادكاڤكاز
OHD|Ohrid|أوخريد
OHE|Mohe|موهي
OHH|Okha|أوخا
OHO|Okhotsk|أوخوتسك
OHS|Sohar|ولاية صحار
OIA|Ourilandia do Norte
OIR|Okushiri|أوكوشيري
OIT|Oita|أويتا
OKA|Okinawa|أوكيناوا
OKC|Oklahoma City|أوكلاهوما سيتي
OKE|Okinoerabujima
OKI|Oki Island
OKJ|Okayama|أوكاياما
OKR|Yorke Island
OLA|Orland|أورلاند
OLB|Olbia|أولبيا
OLF|Wolf Point|وولف بوينت
OLP|Olympic Dam|أوليمبك دام
OLZ|Olyokminsk|أولومنسك
OMA|Omaha|أوماها
OMD|Oranjemund|أورنجيمند
OME|Nome|نوم
OMH|Urmia|نازلوي-يي جونوبي
OMN|Zomin|زامين
OMO|Mostar|موستار
OMR|Oradea|أوراديا
OMS|Omsk|أومسك
OND|Ondangwa|أوندانجوا
ONG|Mornington|مورننجتون
ONJ|Odate Noshiro|أودات نوشيرو
ONK|Olenyok|أولينيوك
ONO|Ontario|أونتاريو
ONQ|Zonguldak|زونغولداق
ONS|Onslow|أونسلوو
ONT|Ontario|أونتاريو
OOK|Toksook Bay|توكسوك باي
OOL|Gold Coast|كوولانجتون
OOM|Cooma|كووما
OPO|Porto|بورتو
OPS|Sinop|سينوب
OQN|Kokand|قوقند
ORB|Orebro|أوريبرو
ORF|Norfolk|نورفولك
ORH|Worcester|ورسستر
ORK|Cork|كورك
ORL MCO SFB|Orlando|أورلاندو
ORN|Oran|وهران
ORU|Oruro|أورورو
ORV|Noorvik|نورفيك
OSA ITM KIX UKB|Osaka|أوساكا
OSD|Ostersund|أوسترسوند
OSI|Osijek|أوسيچيك
OSL TRF|Oslo|أوسلو
OSR|Ostrava|أوستراڤا
OSS|Osh|أوش
OST|Bruges|بروج
OSW|Orsk|أورسك
OSY|Namsos|نامسوس
OTH|North Bend|نورث بيند
OTI|Pitu|جزيرة موروتاي
OTZ|Kotzebue|كوتزبيو
OUA|Ouagadougou|واجادوجو
OUD|Oujda|وجدة
OUI|Ouessant|أوشا
OUL|Oulu|أولو
OVB|Novosibirsk|نوڤوسيبيرسك
OVD|Asturias|أستورياس
OVS|Sovetsky|سوڤتسكي
OWB|Owensboro|أوينسبورو
OXB|Bissau|بيساو
OXF|Oxford|أكسفورد
OYE|Oyem
OZC|Ozamis City|مدينة اوزاميز
OZG|Zagora|زاكورة
OZZ|Ouarzazate|ورزازات
PAB|Bilaspur|بيلاسبور
PAD|Paderborn|بادربورن
PAE|Everett|إيفرت
PAG|Pagadian|باجاديان
PAH|Paducah|بادوكا
PAP|Port-au-Prince|بورت أو برانس
PAR BVA CDG JDP ORY|Paris|باريس
PAS|Paros|باروس
PAT|Patna|باتنا
PAV|Paulo Afonso|باولو أفونسو
PAZ|Poza Rica|بوزا ريكا
PBC|Puebla|بويبلا
PBG|Plattsburgh|بلاتسبورج
PBH|Paro|بارو
PBI DJT|West Palm Beach|ويست بالم بيتش
PBM|Paramaribo|باراماريبو
PBO|Paraburdoo|بارابودو
PBR|Puerto Barrios|بويرتو باريوس
PBU|Putao
PBZ|Plettenberg Bay|بليتنبيرج باي
PCE|Painter Creek
PCL|Pucallpa|بوكالبا
PCN|Picton|بيكتون
PCP|Principe
PCR|Puerto Carreno|بويرتو كارينيو
PDA|Puerto Inirida
PDG|Padang|بادانج
PDL|Ponta Delgada|بونتا ديلجادا
PDP|Punta Del Este|بونتا دل استي
PDS|Piedras Negras|بيدراس نيجراس
PDT|Pendleton|بيندلينتون
PDV|Plovdiv|بلوڤديڤ
PDX|Portland|بورتلاند
PED|Pardubice|باردوبيتسه
PEE|Perm|بيرم
PEG|Perugia|بيروجيا
PEI|Pereira|بيريرا
PEM|Puerto Maldonado|بويرتو مالدونادو
PEN|Penang|بينانج
PER|Perth|برث
PES|Petrozavodsk|بيتروزاڤودسك
PET|Pelotas|بيلوتاس
PEV|Pecs|بيتش
PEW|Peshawar|بيشاور
PEX|Pechora|بيتشورا
PEZ|Penza|بينزا
PFB|Passo Fundo|باسو فوندو
PFO|Paphos|بافوس
PGA|Page|بيچ
PGD|Punta Gorda|بونتا جوردا
PGF|Perpignan|بربينيان
PGH|Pantnagar|بنتناجار
PGK|Pangkal Pinang|بانجكال بينانج
PGU|Asaloyeh|عسلوية
PGV|Greenville|جرينڤيل
PGX|Perigueux|بيريجو
PGZ|Ponta Grossa|بونتا جروسا
PHB|Parnaiba|بارنايبا
PHC|Port Harcourt|بورت هاركورت
PHE|Port Hedland|بورت هيدلاند
PHF|Newport News|نيوبورت نيوز
PHL TTN|Philadelphia|فيلادلفيا
PHO|Point Hope|بوينت هوب
PHS|Phitsanulok|فيتسانولوك
PHW|Phalaborwa|بهالابوروا
PHX AZA SCF|Phoenix|فينيكس
PIA|Peoria|بيوريا
PIH|Pocatello|بوكاتيلو
PIN|Parintins|بارينتينس
PIO|Pisco|بيسكو
PIR|Pierre|بيير
PIS|Poitiers|بواتييه
PIT AGC|Pittsburgh|بيتسبرج
PIU|Piura|بيورا
PIX|Pico Island|جزيرة بيكو
PIZ|Point Lay|بوينت لاي
PJA|Pajala|باچالا
PJM|Puerto Jimenez
PKA|Napaskiak|ناباسكياك
PKB|Parkersburg|باركرسبورج
PKC|Petropavlovsk-Kamchatsky|بتروباڤلوڤسك - كامشاتسكي
PKE|Parkes|باركس
PKN|Pangkalanbun|بانكلانبن
PKR|Pokhara|بوخارا
PKU|Pekanbaru|بيكانبارو
PKV|Pskov|بسكوف
PKY|Palangkaraya|بالانجكارايا
PKZ|Pakse|باكسي
PLH|Plymouth|بليموث
PLJ|Placencia|بلاسينثيا
PLM|Palembang|باليمبانج
PLN|Pellston|بيلستون
PLO|Port Lincoln|بورت لينكولن
PLQ|Palanga|بالانجا
PLS|Providenciales|بروفيدنسياليس
PLV|Poltava|بولتافا
PLW|Palu|بالو
PLX|Semey|سيميبالاتينسك
PLZ|Port Elizabeth|بورت إليزابيث
PMA|Pemba|بمبا
PMC|Puerto Montt|بويرتو مونت
PMF|Parma|بارما
PMG|Ponta Pora
PMI|Palma|بالما مايوركا
PMK|Palm Island|بالم ايلاند
PMO|Palermo|باليرمو
PMR|Palmerston North|بالميرستون نورث
PMV|Porlamar|بورلامار
PMW|Palmas|بالماس
PMY|Puerto Madryn|بويرتو مادرين
PNA|Pamplona|بامبلونا
PND|Punta Gorda|بونتا جوردا
PNH KTI|Phnom Penh|بنوم بنه
PNI|Pohnpei|بوهنباي
PNK|Pontianak|بونتياناك
PNL|Pantelleria|بانتليريا
PNP|Popondetta|بوبوندتا
PNQ|Pune|بيون
PNR|Pointe-Noire|بوينت نوار
PNS|Pensacola|بينساكولا
PNT|Puerto Natales
PNY|Pondicherry|بودوتشيري
PNZ|Petrolina|بترولينا
POA|Porto Alegre|بورتو أليجري
POG|Port Gentil|بورت جنتيل
POJ|Patos De Minas|باتوس دي ميناس
POL|Pemba|بيمبا
POM|Port Moresby|بورت مورسبي
POP|Puerto Plata|بويرتو بلاتا
POR|Pori|بوري
POS|Port Of Spain|بورت أوف سبين
POW|Portoroz|بورتوروز
POZ|Poznan|بوزنان
PPB|Presidente Prudente|بريزيدينت برودينت
PPG|Pago Pago|باغو باغو
PPK|Petropavl|بتروباڤلوڤسك
PPN|Popayan|بوبايان
PPP|Proserpine|بروسيباين
PPQ|Paraparaumu|باراباراومو
PPS|Puerto Princesa|بويرتو برنسيسا
PPT|Papeete|بابيت
PPW|Papa Westray|بابا ويستراي
PQC|Phu Quoc|فو كوك
PQI|Presque Isle|بريسك أيل
PQM|Palenque
PQQ|Port Macquarie|بورت ماكواري
PQS|Pilot Station|بايلوت ستيشن
PQT|Qeqertaq|ققرتاق
PRA|Parana|بارانا
PRC|Prescott|بريسكوت
PRG|Prague|براغ
PRH|Phrae|فراي
PRI|Praslin Island|جزيرة براسلين
PRM|Portimao|بورتيماو
PRN|Pristina|بريشتينا
PRY|Pretoria|بريتوريا
PSA|Pisa|بيزا
PSC|Pasco|باسكو
PSE|Ponce|بونس
PSG|Petersburg|بطرسبورج
PSO|Pasto|باستو
PSP|Palm Springs|بالم سبرينغس
PSR|Pescara|بسكارا
PSS|Posadas|بوساداس
PSU|Putussibau|بوتوسيباو
PTG|Polokwane|بولوكوان
PTO|Pato Branco
PTP|Pointe-a-pitre|أبيم
PTQ|Porto de Moz
PTU|Platinum|بلاتينوم
PTX|Pitalito|پیتالیتو
PTY PAC|Panama City|مدينة بنما
PUB|Pueblo|بويبلو
PUF|Pau|باو
PUJ|Punta Cana|بونتا كانا
PUQ|Punta Arenas|بونتا أريناس
PUS|Busan|بوسان
PUU|Puerto Asis|بويرتو أزيس
PUW|Pullman|بولمان
PUY|Pula|بولا
PVA|Providencia
PVC|Provincetown|بروڤينس تاون
PVD|Providence|بروڤيدنس
PVH|Porto Velho|بورتو فيلهو
PVK|Preveza|بريفيزا
PVR|Puerto Vallarta|بويرتو فالارتا
PVU|Provo|بروڤو
PWE|Pevek|بيفيك
PWM|Portland|بورتلاند
PWQ|Pavlodar|باڤلودار
PXM|Puerto Escondido|بويرتو إسكونديدو
PXO|Porto Santo|بورتو سانتو
PXU|Pleiku|بليكو
PYB|Jeypore
PYG|Gangtok|غانتوك
PYJ|Udachnyj|أوداتشني
PYY|Pai|باي
PZB|Pietermaritzburg|بيترماريتزبرج
PZE|Penzance|پنزانس
PZI|Panzhihua
PZO|Puerto Ordaz|بويرتو أورداز
PZU|Port Sudan|بورت سودان
QBC|Bella Coola|بيلا كولا
QCU|Akunnaaq
QFI|Iginniarfik
QGQ|Attu
QJE|Kitsissuarsuit
QJI|Ikamiut
QMK|Niaqornaarsuk
QOW|Owerri|أيمو
QPW|Kangaatsiaq
QRO|Queretaro|كويريتارو
QRW|Warri|واري
QRY|Ikerasaarsuk
QSF|Setif|سطيف
QSR|Salerno|ساليرنو
QUO|Uyo|أويو
QUP|Saqqaq
QUS|Gusau
RAB|Rabaul|رابول
RAE|Arar|عرعر
RAH|Rafha|رفحاء
RAI|Praia|برايا
RAJ HSR|Rajkot|راچكوت
RAK|Marrakesh|مراكش
RAO|Ribeirao Preto|ريبيراو بريتو
RAP|Rapid City|رابيد سيتي
RAR|Rarotonga|راروتونجا
RAS|Rasht|رشت
RBA|Rabat|الرباط
RBB|Borba
RBQ|Rurrenabaque
RBR|Rio Branco|ريو برانكو
RBY|Ruby|روبي
RBZ|Shahrisabz|شهرسبز
RCB|Richards Bay|ريتشاردز باي
RCH|Riohacha|ريوهاتشا
RCU|Rio Cuarto|ريو كوارتو
RDD|Redding|ردينج
RDM|Redmond|ريدموند
RDN|Redang|جزيرة رداغ
RDO|Radom|رادوم
RDP|Durgapur|درغابور
RDU|Raleigh|رالي/دورهام
RDZ|Rodez|روديز
REC|Recife|ريسيفي
REG|Reggio Calabria|ريجو كالابريا
REK KEF RKV|Reykjavik|ريكيافيك
REL|Trelew|تريليو
REN|Orenburg|أورينبورج
RER|Retalhuleu
RES|Resistencia|ريسيستينسيا
RET|Rost|روست
REU|Reus|ريوس
REX|Reynosa|رینوسا
RFN|Raufarhofn
RFP|Raiatea|راياتيا
RGA|Rio Grande|ريو غراندي
RGI|Rangiroa|رانجيروا
RGK|Gorno-Altaysk|جورنو-ألتايسك
RGL|Rio Gallegos|ريو جاليجوس
RGN|Yangon|يانجون
RGS|Burgos|برغش
RHD|Rio Hondo|ريو هوندو
RHI|Rhinelander|رينلاندر
RHO|Rhodes|رودس
RIA|Santa Maria|سانتا ماريا
RIB|Riberalta|ريبيرالتا
RIC|Richmond|ريتشموند
RIO GIG RRJ SDU|Rio de Janeiro|ريو دي جانيرو
RIS|Rishiri|ريشيري
RIW|Riverton|ريڤرتون
RIX|Riga|ريجا
RIZ|‪Rizhao
RJA|Rajahmundry|راچاموندري
RJH|Rajshahi|راچشاهي
RJK|Rijeka|ريچيكا
RJL|Logrono|لوغرونو
RKD|Rockland|روكلاند
RKS|Rock Springs|روك سبرينجز
RKT|Ras Al Khaimah|رأس الخيمة
RKZ|Xigaze/Rikaze|شيغاتسي
RLG|Rostock|روستوك
RLK|Bayannur|بايانور
RLO|Merlo
RMA|Roma|روما
RMF|Marsa Alam|مرسى علم
RMI|Rimini|ريميني
RMO|Chisinau|كيشيناو
RMQ|Taichung|شالو
RMT|Rimatara
RMU MJV|Murcia
RMZ|Tobolsk|توبولسك
RNA|Arona
RNB|Ronneby|رونيبي
RNJ|Yoronjima|يورونچيما
RNN|Bornholm|بورنهولم
RNO|Reno|رينو
RNS|Rennes|رين
ROA|Roanoke|روانوك
ROC|Rochester|روتشستر
ROI|Roi Et|روي إت
ROK|Rockhampton|روكهامبتون
ROM CIA FCO|Rome|روما
ROO|Rondonopolis|روندونوبوليس
ROP|Rota|روتا
ROR|Koror|كورور
ROS|Rosario|روساريو
ROT|Rotorua|روتوروا
ROV|Rostov|روستوڤ
ROW|Roswell|روزويل
RPR|Raipur|رايبور
RQY|Shimoga|شيموغا
RRG|Rodrigues Island|جزيرة رودريجز
RRK|Rourkela
RRR|Raroia
RRS|Roros|روروس
RSA|Santa Rosa|سانتا روزا
RSD|Rock Sound|روك ساوند
RST|Rochester|روتشستر
RSU|Yeosu|يوسو
RTB|Roatan|رواتان
RTG|Ruteng
RTM|Rotterdam|روتردام
RTW GSV|Saratov|ساراتوڤ
RUH|Riyadh|الرياض
RUN|Saint-Denis|سانت دنيس دي لا رينيون
RUR|Rurutu|روروتو
RUT|Rutland|روتلاند
RVD|Rio Verde|ريو فيردي
RVE|Saravena|ساراونا
RVK|Roervik|رورڤيك
RVN|Rovaniemi|روفانيمي
RVV|Rairua|رايفافاي
RXS|Roxas City|مدينة روكساس
RYK|Rahim Yar Khan|رحيم يار خان
RYL|Lower Zambezi NP
RZE|Rzeszow|چيسوف
RZH|Preobrazheniye
RZV|Rize|ريزة
SAB|Saba|سابا
SAC MHR SMF|Sacramento|ساكرامنتو
SAF|Santa Fe|سانتا في
SAG|Shirdi
SAH|Sanaa|صنعاء
SAI|Siem Reap|سيام ريب
SAL ILS|San Salvador|سان سلفادور
SAN CLD|San Diego|سان دييجو
SAO CGH GRU RTE VCP|Sao Paulo|ساو باولو
SAP|San Pedro Sula|سان بيدرو سولا
SAT|San Antonio|سان أنطونيو
SAV|Savannah|ساڤانا
SBA|Santa Barbara|سانتا باربارا
SBH|Saint Barthelemy|سانت بارثليمي
SBN|South Bend|ساوث بند
SBP|San Luis Obispo|سان لويس أوبيسبو
SBR|Saibai Island
SBT|Sabetta
SBW|Sibu|سيبو
SBY|Salisbury-Ocean City|ساليسبري-أوشن سيتي
SBZ|Sibiu|سيبيو
SCC|Prudhoe Bay/Deadhorse|برودهو باي/ ديدهورس
SCE|State College|ستايت كولدچ
SCK|Stockton|ستوكتون
SCL|Santiago|سانتياجو
SCN|Saarbruecken|ساربروكن
SCO|Aktau|أكتاو
SCQ|Santiago De Compostela|سانتياغو دي كومبوستيلا
SCR|Sälen
SCT|Socotra|سقطرى
SCU|Santiago|سانتياغو
SCV|Suceava|سوتشافا
SCW|Syktyvkar|سيكتيڤكار
SCY|San Cristobal|سان كريستوبال
SCZ|Santa Cruz Island|جزيرة سانتا كروز
SDD|Lubango|لوبانجو
SDE|Santiago Del Estero|سانتياجو ديل استيرو
SDF|Louisville|لويڤيل
SDG|Sanandaj|سننداچ
SDJ|Sendai|سنداي
SDK|Sandakan|سانداكان
SDL|Sundsvall|سوندسڤال
SDN|Sandane|ساندان
SDP|Sand Point|ساند بوينت
SDQ JBQ|Santo Domingo|سانتو دومينغو
SDR|Santander|سانتاندير
SDW|Malvan
SDX|Sedona|سيدونا
SDY|Sidney|سيدني
SDZ LSI|Shetland Islands|جزر شتلاند
SEA BFI|Seattle|سياتل
SEB|Sebha|سبها
SEK|Srednekolymsk|سريدنكوليمسك
SEL GMP ICN|Seoul|سول
SES|Svetlogorsk|سفتلوغورسك
SET|Serra Talhada
SEU|Seronera|سيرونيرا
SEZ|Mahe|جزيرة ماهي
SFA|Sfax|صفاقس
SFG|Saint Martin|سانت مارتن
SFJ|Kangerlussuaq|كانجرلوسواك
SFL|São Filipe
SFN|Santa Fe|سانتا في
SFO|San Francisco|سان فرانسيسكو
SFT|Skelleftea|سكيليفتيا
SGC|Surgut|سورجوت
SGD|Sonderborg|سوندربورج
SGF|Springfield|سبرينغفيلد
SGN|Ho Chi Minh City|مدينة هو تشي منه
SGU|Saint George|سانت چورچ
SGX|Songea|سانگی
SHA PVG|Shanghai|شانغهاي
SHB|Nakashibetsu|ناكاشيبتسو
SHC|Shire|شاير
SHD|Staunton|ستونتون
SHE|Shenyang|شينيانغ
SHF|Shihezi|شيهيزي
SHG|Shungnak|شونجناك
SHH|Shishmaref|شيشماريف
SHI|Shimojishima
SHJ|Sharjah|الشارقة
SHL|Shillong|اومروي
SHM|Shirahama|شيراهاما
SHS|Shashi
SHV|Shreveport|شريفبورت
SHW|Sharurah|شرورة
SHX|Shageluk|شاجيلوك
SID|Sal|سال
SIF|Simara
SIN XSP|Singapore|سنغافورة
SIP|Simferopol|سيمفروبول
SIR|Sion|سيون
SIS|Sishen|سيشن
SIT|Sitka|سيتكا
SJC|San Jose|سان خوسيه
SJD CSL|San Jose Del Cabo|سان خوسيه كابو
SJE|San Jose del Guaviare|سان خوسه دل گاوریاره
SJI|San Jose|سان خوسيه
SJJ|Sarajevo|سراييفو
SJK|Sao Jose Dos Campos|ساو جوزيه دوس كامبوس
SJL|Sao Gabriel|سائو غابريل دا كاشويرا
SJO|San Jose|سان خوسيه
SJP|Sao Jose Do Rio Preto|ساو جوزية دو ريو بريتو
SJT|San Angelo|سان أنچيلو
SJU SIG|San Juan|سان خوان
SJW|Shijiazhuang|شيچياتشوانغ
SJZ|Sao Jorge|جزيرة ساو خورخي
SKB|Basseterre|سانت كيتس
SKD|Samarkand|سمرقند
SKG|Thessaloniki|سالونيك
SKH|Surkhet
SKJ|Singkawang|سينغكوانغ
SKK|Shaktoolik|شاكتوليك
SKN|Stokmarknes|ستوكماركنه
SKO|Sokoto|ولاية صكتو
SKP|Skopje|سكوبيه
SKT|Sialkot|سيالكوت
SKU|Skiros|سكيروس
SKX|Saransk|سارانسك
SKZ|Sukkur|سکر
SLA|Salta|سالتا
SLC|Salt Lake City|سولت ليك سيتي
SLE|Salem|سالم
SLK|Saranac Lake|ساراناك ليك
SLL|Salalah|صلالة
SLM|Salamanca|سلامنكا
SLN|Salina|سالينا
SLP|San Luis Potosi|سان لويس بوتوسي
SLU UVF|Castries|سانت لوتشيا
SLV|Simla|شيملا
SLW|Saltillo|سالتيلو
SLY|Salekhard|ساليخارد
SLZ|São Luis|ساو لويز
SMA|Santa Maria|جزيرة سانتا ماريا
SMI|Samos|ساموس
SMK|St. Michael|سانت مايكل
SMQ|Sampit|سامبت
SMR|Santa Marta|سانتا مارتا
SMS|Sainte Marie
SMT|Sorriso
SMX|Santa Maria|سانتا ماريا
SNC|Salinas|ساليناس
SNN|Shannon|شانون
SNO|Sakon Nakhon|ساكون ناكون
SNP|Saint Paul Island|سانت بول
SNR|Saint-Nazaire|سانت نازير
SNU|Santa Clara|سانتا كلارا
SNW|Thandwe|ثاندوي
SOC|Surakarta|سوراكارتا
SOF|Sofia|صوفيا
SOG|Sogndal|سوجندال
SOJ|Sorkjosen|سوركهوزين
SON|Espiritu Santo|إسبيريتو سانتو
SOQ|Sorong|سورونج
SOU|Southampton|ساوثهامبتون
SOW|Show Low|شو لو
SOY|Stronsay|سترونساي
SPC|Santa Cruz De La Palma|سانتا كروز دي لا بالما
SPD|Saidpur|سيدبور
SPI|Springfield|سبرينجفيلد
SPK CTS OKD|Sapporo|سابورو
SPN|Saipan|سايبان
SPP|Menongue|مننگو
SPR|San Pedro|بلدة سان بيدرو
SPU|Split|سبليت
SPY|San Pedro|سان بيدرو
SQD|Shangrao|شانغراو
SQG|Sintang|سينتانج
SQJ|Sanming|سامينغ
SRE|Sucre|سوكري
SRG|Semarang|سمارانج
SRP|Stord|ستورد
SRQ|Sarasota|ساراسوتا
SRY|Sari|ساري
SRZ VVI|Santa Cruz|سانتا كروز دي لا سييرا
SSA|Salvador|سالفادور
SSG|Malabo|مالابو
SSH|Sharm El Sheikh|شرم الشيخ
SSI BQK|Brunswick|برونزويك
SSJ|Sandnessjoen|ساندنيسيون
SSM CIU|Sault Ste. Marie|سولت سانت ماري
SSX|Singita Safari Lodge
STC|Saint Cloud|سانت كلاود
STG|Saint George Island|سانت جورج
STI|Santiago|سانتياغو
STL SUS|St Louis|سانت لويس
STM|Santarem|سانتاريم
STO ARN BMA NYO VST|Stockholm|ستوكهولم
STR|Stuttgart|شتوتجارت
STS|Santa Rosa|سانتا روسا
STT|Saint Thomas|سانت توماس
STV|Surat|سورات جوچارات
STW|Stavropol|ستاڤروبول
STX|Saint Croix|سانتا كروز
SUB|Surabaya|سورابايا
SUF|Lamezia Terme|لاميتسيا تيرمي
SUG|Surigao|شوريجاو
SUI|Sukhumi|سوخومي
SUJ|Satu Mare|ساتو مار
SUK|Batagay-Alyta
SUN|Sun Valley|صن ڤالي
SUV|Suva|سوڤا
SUX|Sioux City|سيوكس سيتي
SUY|Suntar|سونتار
SVA|Savoonga|ساڤونغا
SVB|Sambava
SVC|Silver City|سيلڤر سيتي
SVD|St Vincent|سانت فينسنت
SVG|Stavanger|ستافنجر
SVI|San Vicente del Caguan|سان ویسنته دل کاگوان
SVJ|Svolvaer|سڤولڤير
SVL|Savonlinna|سافونلينا
SVP|Kuito|کویتو
SVQ|Sevilla|إشبيلية
SVU|Savusavu|ساڤوساڤو
SVX|Yekaterinburg|يكاترينبورج
SVZ|San Antonio
SWA|Shantou|چي يانغ
SWF|Newburgh|نيوبورج
SWL|San Vicente
SWO|Stillwater|ستيلووتر
SWQ|Sumbawa Besar|سمباوا بيسار
SWS|Swansea|سونزي
SWT|Strezhevoy|ستريزهيڤوي
SWV|Evensk
SXB|Strasbourg|ستراسبورغ
SXK|Saumlaki
SXM|Sint Maarten|سينت مارتن
SXP|Nunam Iqua|نونام إكوا
SXR|Srinagar|سريناجار
SXV|Salem
SXZ|Siirt|سيرت
SYD WSI|Sydney|سيدني
SYM JMJ|Simao|بوير
SYO|Shonai|شوناي
SYR|Syracuse|سيراكيوز
SYS|Saskylakh
SYU|Warraber
SYX|Sanya|سانيا
SYY|Stornoway|ستورنووي
SYZ|Shiraz|شيراز
SZA|Soyo|سويو
SZE|Semera|سيمرا
SZF|Samsun|سامسون
SZG|Salzburg|سالزبورج
SZH|Senipah
SZI|Zaysan
SZK|Skukuza|سكوكوزا
SZX|Shenzhen|شينزين
SZY|Szymany
SZZ|Szczecin|شيتسين
TAB|Tobago|توباجو
TAC|Tacloban|تاكلوبان
TAE|Daegu|دايجو
TAG|Tagbilaran|تاجبيلاران
TAH|Tanna|تانا
TAK|Takamatsu|تاكاماتسو
TAM|Tampico|تامبيكو
TAO|Qingdao|تشينغداو
TAP|Tapachula|تاباتشولا
TAS|Tashkent|طشقند
TAT|Poprad|بوبراد/ تاتري
TAY|Tartu|تارتو
TBB|Tuy Hoa|توي هوا
TBG|Tabubil
TBO|Tabora|تابورا
TBP|Tumbes|طمبيز
TBS|Tbilisi|تبليسي
TBT|Tabatinga|تاباتينجا
TBU|Nuku'alofa|نوكوألوفا
TBW|Tambov|تامبوڤ
TBZ|Tabriz|تبريز
TCA|Tennant Creek
TCB|Treasure Cay|تريچر كاى
TCG|Tacheng
TCI TFN TFS|Tenerife|تنريفي
TCO|Tumaco|توماكو
TCP|Taba|طابا
TCQ|Tacna|تاكنا
TCR|Tuticorin|توتيكورين
TCZ|Tengchong|تنغ تشونغ
TDD|Trinidad|ترينيداد
TDK|Taldykorgan|تالديكورغان
TDX|Trat|ترات
TEB|Teterboro|تتربورو
TEE|Tebessa|تبسة
TEF|Telfer|تيلفر
TEN|Tongren|تونغرين
TEQ|Tekirdag|تكيرداغ
TER|Terceira|جزيرة تيرسييرا
TET|Tete|تيتي
TEX|Telluride|تيلورايد
TEZ|Tezpur|سالونيباري
TFF|Tefe|تيفيه
TFL|Teofilo Otoni|تيوفيلو أوتوني
TGC|Sarikei
TGD|Podgorica|بودجوريتسا
TGG|Kuala Terengganu|كوالا تيرينجانو
TGI|Tingo Maria|تينجو ماريا
TGK|Taganrog|تاغانروغ
TGM|Tirgu Mures|تارغو موريش
TGO|Tongliao|تونغلياو
TGP|Bor|بور
TGR|Touggourt|تقرت
TGT|Tanga|تنجا
TGU|Tegucigalpa|تيجوسيجالبا
TGZ|Tuxtla Gutierrez|توكستلا جوتيريز
THD|Thanh Hoa|تان هوا
THE|Teresina|تيريسينا
THL|Tachilek|تيكيلك
THN|Trollhattan|ترولهتان
THR IKA|Tehran|طهران
THS|Sukhothai|سوكوتاي
THU|Pituffik|بيتوفيك
THX|Turukhansk|توروخانسك
TIA|Tirana|تيرانا
TID|Tiaret|تيارت
TIF|Taif|الطائف
TIH|Tikehau Atoll|تيكيهاو أتول
TIJ|Tijuana|تيخوانا
TIM|Tembagapura|تيمباجابورا
TIN|Tindouf|تيندوف
TIR|Tirupati|تيروباتي
TIU|Timaru|تيمارو
TIV|Tivat|تيڤات
TIZ|Tari
TJA|Tarija|تاريجا
TJH|Toyooka|تويوكا
TJK|Tokat|توقات
TJM|Tyumen|تيومين
TJQ|Tanjung Pandan|تانچونج باندان
TJU|Kulyab|كولياب
TKD|Takoradi|تاكورادي
TKG|Bandar Lampung|باندار لامبونج
TKK|Truk|ترك
TKM|Taksimo|ريف تاكسيمو
TKN|Tokunoshima
TKQ|Kigoma|كيجوما
TKS|Tokushima|توكوشيما
TKU|Turku|توركو
TLA|Teller|تيلير
TLE|Toliara|توليارا
TLH|Tallahassee|تالاهاسي
TLI|Tolitoli
TLK|Talakan
TLL|Tallinn|تالين
TLM|Tlemcen|تلمسان
TLN|Toulon|تولون
TLQ|Turpan|توربان
TLS|Toulouse|تولوز
TLT|Tuluksak|تولوكساك
TLU|Tolu|تولو
TLV|Tel Aviv Yafo|تل أبيب
TLY|Plastun|بلاستون
TMC|Tambolaka|تامبولاكا
TME|Tame|تايم
TMI|Tumlingtar|توملينج تار
TMJ|Termez|ترمذ
TML|Tamale|تامالي
TMM|Toamasina|تواماسينا
TMP|Tampere|تامبيري
TMR|Tamanrasset|تامنراست
TMS|Sao Tome Island|جزيرة ساو تومي
TMT|Trombetas
TMU|Tambor|تامبور
TMW|Tamworth|تامورث
TMX|Timimoun|تيميمون
TNA|Jinan|چينان
TNE|Tanegashima|تانيغاشيما
TNG|Tangier|طنجة
TNH|Tonghua|سانيوانبو
TNJ|Tanjung Pinang|تانچونج بينانج
TNN|Tainan|تاينان
TNR|Antananarivo|أنتاناناريفو
TOD|Tioman|جزيرة تيومان
TOE|Tozeur|توزير
TOF|Tomsk|تومسك
TOH|Torres
TOL|Toledo|توليدو
TOS|Tromso|ترومسو
TOY|Toyama|توياما
TPA PIE|Tampa|تامبا
TPE TSA|Taipei|تايبيه
TPP|Tarapoto|تارابوتو
TPQ|Tepic|تيبيك
TPS|Trapani|تراباني
TQL|Tarko-Sale|تاركو-سال
TQO|Tulum
TQR|San Domino Island
TRC|Torreon|توريون
TRD|Trondheim|تروندهايم
TRE|Tiree|تيري
TRG|Tauranga|تاورانجا
TRI|Blountville|بريستول
TRK|Tarakan|تاراكان
TRN|Turin|تورينو
TRO|Taree|تاري
TRR|Trincomalee|ترينكومالي
TRS|Trieste|ترييستي
TRU|Trujillo|تروخيو
TRV|Thiruvananthapuram|ثيروفانانثابورام
TRW|Tarawa|تاراوا
TRZ|Tiruchirappalli|تيريوشيرابالي
TSJ|Tsushima|تسوشيما
TSN|Tianjin|تيانچين
TSR|Timisoara|تيميشوارا
TST|Trang|ترانج
TSV|Townsville|تاونسفيل
TTA|Tan Tan|طانطان
TTE|Ternate|تيرناتي
TTJ|Tottori|توتوري
TTT|Taitung|مدينة تايتانج
TTU|Tetuan|تطوان
TUB|Tubuai|جزر أوسترال
TUC|Tucuman|سان ميغيل دي توكومان
TUF|Tours|تور
TUG|Tuguegarao|توجوجاراو
TUI|Turaif|طريف
TUK|Turbat|تُربت
TUL|Tulsa|تولسا
TUN|Tunis|تونس
TUO|Taupo|تاوبو
TUP|Tupelo|توبيلو
TUR|Tucurui|توكوروي
TUS|Tucson|توسان
TUU RSI|Tabuk|تبوك
TVC|Traverse City|تراڤيرس سيتي
TVF|Thief River Falls|ثيف ريڤر فولز
TVS|Tangshan|تانغشان
TVU|Taveuni|تاڤيوني
TVY|Dawei|دوه
TWB WTB|Toowoomba|توومبا
TWF|Twin Falls|توين فولز
TWT|Tawi Tawi|تاوي تاوي
TWU|Tawau|تاواو
TXE|Takengon|تاكنغون
TXF|Teixeira de Freitas|تيكسيرا دو فريتاس
TXG|Taichung|تاي شانغ
TXK|Texarkana|تيكساركانا
TXN|Tunxi|تونشي
TYD|Tynda|تيندا
TYF|Torsby|تورسبي
TYL|Talara|تالارا
TYN|Taiyuan|تاي يوان
TYO HND NRT|Tokyo|طوكيو
TYR|Tyler|تايلر
TYS|Knoxville|نوكسڤيل
TZL|Tuzla|توزلا
TZX|Trabzon|طرابزون
UAK|Narsarsuaq|نارسارسواك
UAQ|San Juan|سان خوان
UAS|Samburu
UBA|Uberaba|أوبيرابا
UBJ|Ube|يوبي
UBN|Ulaanbaatar|أولان باتار
UBP|Ubon Ratchathani|أوبون راتشاثاني
UBS GTR|Columbus|كولومبوس
UBU|Kalumburu
UCT|Ukhta|أوختا
UDI|Uberlandia|أوبرلانديا
UDJ|Uzhhorod|أوجهورود
UDR|Udaipur|اودايبور
UEL|Quelimane|كيليمان
UEO|Kumejima|كومي چيما
UET|Quetta|كويتا
UFA|Ufa|أوفا
UGC|Urgench|أورجينتش
UIB|Quibdo|كويبدو
UIH|Qui Nhon|كوي نهون
UIK|Ust-Ilimsk|أوست-إيليمسك
UIN|Quincy|كوينسي
UIO|Quito|كيتو
UIP|Quimper|كيمبير
UKA|Ukunda|أوكوندا
UKE|Bhawanipatna
UKG|Ust-Kuyga|أست-كويغا
UKK|Oskemen|اوست-كامنوجورسك
UKX|Ust-Kut|أوست-كوت
ULG|Ulgii|أولجي
ULH|AlUla|العلا
ULK|Lensk|لينسك
ULO|Ulaangom|اولانگام
ULY ULV|Ulyanovsk|أوليانوڤسك
ULZ|Uliastai|ألياستاي
UMB|Kalumbila
UME|Umea|أوميا
UMS|Ust-Maya|أست-مايا
UMU|Umuarama
UNA|Una
UNG|Kiunga|کیونگا
UNK|Unalakleet|أونالاكليت
UNN|Ranong|محافظة رانونج
UPG|Makassar|أوچونج باندانج
UPN|Uruapan|أوروابان
URA|Oral|أورالش
URC|Urumqi|أورومتشي
URE|Kuressaare|كوريسار
URG|Uruguaiana|أوروجويانا
URJ|Uraj|اوراچ
URS|Kursk|كورسك
URT|Surat Thani|سورات تاني
URY|Al Qurayyat|القريات
USA|Concord|كونكورد
USH|Ushuaia|أوشوايا
USJ|Usharal
USK|Usinsk|أوسينسك
USM|Koh Samui|كوه ساموي
USN|Ulsan|أولسان
USR|Ust-Nera|أست-نيرا
UST|St Augustine|سانت أوغسطين
USU|Busuanga|بوسوانجا
UTH|Udon Thani|أودون تاني
UTN|Upington|آبنجتون
UTP|Pattaya|يوتاباو
UTS|Ust-Tsilma
UTT|Umtata|اومتاتا
UUA|Bugulma|بوجولما
UUD|Ulan-Ude|أولان-أودي
UUS|Yuzhno-Sakhalinsk|يوجنو-ساخالينسك
UVE|Ouvea|أوفيا
UYN|Yulin|يولين
UYU|Uyuni
UZR|Urzhar
VAA|Vaasa|فآسا
VAG|Varginha|فارجينها
VAI|Vanimo|وانیمو
VAK|Chevak|تشيڤاك
VAM|Maamigili|ماميجيلي
VAN|Van|ڤان
VAO|Suavanao
VAQ|Vanavara|فانافارا
VAR|Varna|ڤارنا
VAS|Sivas|سيڤاس
VAV|Vava'u|ڤاڤيو
VAW|Vardoe|ڤاردو
VBA|Ann
VBY|Visby|ڤيسبي
VCA|Can Tho|كان ثوه
VCE TSF|Venice|البندقية
VCL|Tamky|مطار تامكي-تشولاي
VCS|Con Dao|كون داو
VCT|Victoria|فيكتوريا
VDC|Vitoria Da Conquista|فيتوريا دا كونكيستا
VDE|Valverde|فالفيردي
VDH|Dong Hoi|دونج هوي
VDM|Viedma|فيدما
VDO|Van Don
VDS|Vadso|ڤادسو
VDY|Vidyanagar
VDZ|Valdez|ڤالديز
VEL|Vernal|ڤيرنال
VEO|Severo-Yeniseyskiy
VER|Veracruz|ڤيراكروز
VFA|Victoria Falls|شلالات فيكتوريا
VGA|Vijayawada|فيچاياوادا
VGD|Vologda|ڤولوجدا
VGO|Vigo|ڤيجو
VGZ|Villagarzon|موکوآ
VHC|Saurimo|سوریمو
VHM|Vilhelmina|ڤيلهلمينا
VHV|Verkhnevilyuysk|فيركنيفيليويسك
VIE|Vienna|فيينا
VIF|Vieste|فييستي
VII|Vinh|فينه
VIJ|Virgin Gorda|فيرجين جوردا
VIL|Dakhla|الداخلة
VIN|Vinnytsia|فينيتسا
VIT|Vitoria-Gasteiz|ڤيتوريا
VIX|Vitoria|فيتوريا
VKG|Rach Gia|راش جيا
VKT|Vorkuta|ڤوركوتا
VLC|Valencia|ڤالنسيا
VLD|Valdosta|ڤالدوستا
VLI|Port Vila|بورت ڤيلا
VLL|Valladolid|بلد الوليد
VLN|Valencia|ڤالنسيا
VLY|Anglesey|ڤالى
VNO|Vilnius|ڤيلنيوس
VNS|Varanasi|ڤاراناسي
VNX|Vilanculos|ڤيلانكولوس
VOG|Volgograd|ڤولجوجراد
VOL|Volos|فولوس
VOZ|Voronezh|ڤورونيز
VPE|Ondjiva
VPS|Fort Walton Beach|فورت والتون بيتش
VPY|Chimoio|شيمويو
VQS|Vieques|ڤيكيس
VRA|Varadero|ڤاراديرو
VRB|Vero Beach|ڤيرو بيتش
VRC|Virac|ڤيراك
VRL|Vila Real|ڤيلا ريال
VRN VBS|Verona|فيرونا
VRY|Vaeroy
VSA|Villahermosa|ڤيلاهيرموسا
VSE|Viseu|ڤيسيو
VTB|Vitebsk|فيتيبسك
VTE|Vientiane|ڤينتيان
VTZ|Visakhapatnam|فيشاكاباتنام
VUP|Valledupar|ڤاليدوبار
VUS|Velikij Ustyug|فيليكي أوستيوج
VVC|Villavicencio|ڤيلاڤيسنسيو
VVO|Vladivostok|ڤلاديڤوستوك
VVZ|Illizi|إليزي
VXC|Lichinga|ليشنجا
VXE|Sao Vicente|ساو فيسينت
VXO|Vaxjo|ڤاكسهو
VYI|Vilyuysk|فيليويسك
WAA|Wales|ويلز
WAE|Wadi Ad Dawasir|وادي الدواسر
WAG|Wanganui|وانجانوي
WAS DCA IAD|Washington|واشنطن
WAW WMI|Warsaw|وارسو
WBB|Stebbins|ستيبينس
WBM|Wapenamanda|وابناماندا
WCA MHC|Castro|كاسترو
WDH ERS|Windhoek|ويندهوك
WDS|Shiyan|شيان
WEF|Weifang|ويفانج
WEH|Weihai|ويهاي
WEI|Weipa|ويبا
WGA|Wagga Wagga|واجا واجا
WGN|Shaoyang|شاويانغ
WGP|Waingapu|وينجابو
WHA|Wuhu|ووهو
WHK|Whakatane|واكيتاني
WIC|Wick|ويك
WIN|Winton|وينتون
WJR|Wajir|واچير
WJU|Wonju|ونچو
WKJ|Wakkanai|واكاناي
WLG|Wellington|ويلينجتون
WLK|Selawik|سيلاويك
WLS|Wallis Island|واليس آيلاند
WMN|Maroantsetra
WMO|White Mountain|وايت مونتين
WMX|Wamena|وامينا
WNA|Napakiak|ناباكياك
WNH|Wenshan|وينشان
WNN|Wunnummin Lake|واونومين ليك
WNP|Naga|ناجا
WNZ|Wenzhou|ونزهو
WOL|Wollongong|ولونغونغ
WRE|Whangarei|وانجاري
WRO|Wroclaw|ڤروتسواف
WRY|Westray|ويستراي
WSZ|Westport|ويستبورت
WUA|Wuhai|ووهاي
WUH|Wuhan|ووهان
WUS|Wuyishan|وايشان
WUT|Xinzhou|شينتشو
WUX|Wuxi|ووشي
WUZ|Wuzhou|واتشو
WVB|Walvis Bay|ولڤس باي
WWK|Wewak|ويواك
WXN|Wanzhou|وانكزيان
WYA|Whyalla|واييالا
WYS|West Yellowstone|ويست يلوستون
XAI|Xinyang|شينيانج
XAP|Chapeco|تشابيكو
XBE|Bearskin Lake
XBJ|Birjand|بيرچند
XCH|Christmas Island
XCR|Chalons-en-Champagne|شالون أن شمباني
XFN|Xiangyang|چيانغيانغ
XGR|Kangiqsualujjuaq|كانجيكسوالوجواك
XHV GHV|Brasov|براشوف
XIC|Xichang|زيتشانغ
XIL|Xilinhot|زيلينهوت
XIY|Xian|شيان
XKH|Xieng Khouang|زينغ خوانغ
XMH|Manihi
XMN|Xiamen|زيامن
XMY|Yam Island|جزيرة يام
XNH|Nasiriyah|الناصرية
XNN|Xining|سينينغ
XNT|Xingtai|شينغتاي
XPL|Comayagua|كوماياغوا
XQP|Quepos|قبوس
XRY|Jerez de la Frontera|خيريز دي لا فرونتيرا
XSC|South Caicos
XUZ|Xuzhou|زوزاهو
XWA ISN|Williston|ويليستون
YAA|Anahim Lake|أناهيم ليك
YAB|Arctic Bay|أركتيك باي
YAE|Yartsevo|يارتسيفو
YAG|Fort Frances|فورت فرانسيس
YAK|Yakutat|ياكوتات
YAM|Sault Ste. Marie|سولت ساينت ماري
YAO NSI|Yaounde|ياوندي
YAP|Yap|ياب
YAT|Attawapiskat|أتاوابيسكات فرست نيشن
YAX|Angling Lake|أنجليج ليك
YAY|St Anthony|سانت أنتوني
YAZ|Tofino|توفينو
YBC|Baie Comeau|باي كوميو
YBG|La Baie|لا باى
YBK|Baker Lake
YBL|Campbell River|كامبل ريفر
YBP|Yibin|يبين
YBR|Brandon|براندون
YBV|Berens River|بيرنز ريفر
YBX|Blanc Sablon|بلون سابلون
YCB|Cambridge Bay|كامبردج باى
YCD|Nanaimo|نانايمو
YCG|Castlegar|كاستليجار
YCL|Charlo|تشارلو
YCO|Kugluktuk|كوجلوكتوك
YCS|Chesterfield Inlet
YCU|Yuncheng|يونتشنغ
YDA|Dawson City|داوسون سيتي
YDF|Deer Lake|دير ليك
YDP|Nain|نايين
YDQ|Dawson Creek|دوسن كريك
YEA YEG|Edmonton|إدمونتون
YEI|Bursa|بورصة
YEK|Arviat|أرفيات
YEV|Inuvik|إنوفيك
YFA|Fort Albany|فورت ألباني فرست نيشن
YFB|Iqaluit|إيكالويت
YFC|Fredericton|فريدريكتون
YFO|Flin Flon|فلين فلون
YFS|Fort Simpson|فورت سيمبسون
YGJ|Yonago|يوناجو
YGK|Kingston|كينجستون
YGL|La Grande|لا جراند
YGO|Gods Lake Narrows|جدز ليك ناروز
YGP|Gaspe|جاسب
YGR|Iles De La Madeleine|ليججول دو لامادلين
YGT|Igloolik|إيجلوليك
YGW|Kuujjuarapik|كوچوارابيك
YGX|Gillam|جيلام
YHD|Dryden|درايدن
YHI|Holman|ألوكاكتوك
YHK|Gjoa Haven|جچوا هاڤن
YHO|Hopedale|هوبديل
YHP|Poplar Hill
YHR|Chevery
YHY|Hay River|هاي ريفر
YHZ|Halifax|هاليفاكس
YIC|Yichun|ييتشون
YIE|Aershan|أراكسان
YIH|Yichang|يتشانغ
YIN|Yining|يننغ
YIO|Pond Inlet|بوند إنليت
YIV|Island Lake|آيلاند ليك
YIW|Yiwu|ييوو
YKA|Kamloops|كاملوبس
YKF|Kitchener|كيتشنر
YKG|Kangirsuk|كانجيرسوك
YKH|Yingkou|ينغكو
YKL|Schefferville|شيفرفيل
YKM|Yakima|ياكيما
YKO|Yuksekova
YKQ|Waskaganish|واسكاجانيش
YKS|Yakutsk|ياكوتسك
YKU|Chisasibi|شيزازيبي
YLC|Kimmirut|كيميروت
YLL|Lloydminster|لويدمنستر
YLW|Kelowna|كيلونا
YLX|Yulin|يولين
YMM|Fort McMurray|فورت ماكموراي
YMN|Makkovik|ماكوڤيك
YMO|Moosonee|موسوني
YMQ YHU YMX YUL|Montreal|مونتريال
YMT|Chibougamau|شيبوجامو
YNB|Yanbu|ينبع
YNC|Wemindji
YNE|Norway House|نورواي هاوس
YNJ|Yanji|يانچي
YNP|Natuashish|ناتواشيش
YNS|Nemiscau|نميسكاو
YNT|Yantai|يانتاى
YNY|Yangyang|يانجيانج
YNZ|Yancheng|يانتشنغ
YOC|Old Crow
YOJ|High Level|هاي ليڤيل
YOL|Yola|يولا
YOW YND|Ottawa|أوتاوا
YPA|Prince Albert|برينس ألبرت
YPJ|Aupaluk|أوبالوك
YPM|Pikangikum|بيكانغيكوم فرست نيشن
YPN|Port Menier
YPQ|Peterborough|بيتيربوروغ
YPR|Prince Rupert|برينس روبيرت
YPW|Powell River|بويل ريفر
YPX|Puvirnituq|بوفيرنيتوك
YPY|Fort Chipewyan|فورت تشيبوايان
YQB|Quebec|كيبك
YQD|The Pas|ذا باس
YQF|Red Deer|رد دير
YQG|Windsor|وندسور
YQK|Kenora|كينورا
YQL|Lethbridge|ليثبريدج
YQM|Moncton|مونكتون
YQQ|Comox|كوموكس
YQR|Regina|ريچينا
YQT|Thunder Bay|ثاندر باي
YQU|Grande Prairie|جراند براري
YQX|Gander|جاندر
YQY|Sydney|سيدني
YQZ|Quesnel|كويسنيل
YRB|Resolute|رسوليوت
YRG|Rigolet|ريغولت
YRL|Red Lake|ريد ليك
YRT|Rankin Inlet|رانكين إنليت
YSB|Sudbury|سودبوري
YSF|Stony Rapids
YSJ|Saint John|سان جون
YSK|Sanikiluaq|سانيكيلوك
YSM|Fort Smith|فورت سميث
YSO|Postville|بوستڤيل
YSQ|Songyuan|سونغيوان
YTE|Cape Dorset|كيب دورست
YTH|Thompson|تومبسون
YTM|Mont Tremblant|مونت تريمبلانت
YTO YHM YTZ YYZ|Toronto|تورونتو
YTQ|Tasiujaq|تاسيوچاك
YTS|Timmins|تيمينز
YTY|Yangzhou|يانغزاو
YUM|Yuma|يوما
YUS|Yushu
YUT|Repulse Bay|نوجات
YUX|Hall Beach|هوول بيتش
YUY|Rouyn-Noranda|روين
YVB|Bonaventure|بونأفنتور
YVM|Qikiqtarjuaq|كيكيكتارجواك
YVO|Val-D'Or|فال دى أور
YVP|Kuujjuaq|كوچواك
YVQ|Norman Wells|نورمان ويلز
YVR CXH YDT|Vancouver|ڤانكوفر
YWB|Kangiqsujuaq|كانجيكسوچواك
YWG|Winnipeg|وينيبيج
YWK|Wabush|وابوش
YWL|Williams Lake|ويليامز ليك
YXC|Cranbrook|كرانبروك
YXE|Saskatoon|ساسكاتون
YXH|Medicine Hat|ميديسن هات
YXJ|Fort St John|فورت سانت جون
YXL|Sioux Lookout|سيوكس لوكاوت
YXN|Whale Cove
YXP|Pangnirtung|بانجنرتونج
YXS|Prince George|برينس جورج
YXT|Terrace|تيراس
YXU|London|لندن
YXX|Abbotsford|أبوتسفورد
YXY|Whitehorse|وايت هورس
YYA|Yueyang|يوييانغ
YYB|North Bay|نورث باي
YYC|Calgary|كالجاري
YYD|Smithers|سميذرز
YYE|Fort Nelson|فورت نيلسون
YYF|Penticton|بينتيكتون
YYG|Charlottetown|تشارلوت تاون
YYJ YWH|Victoria|ڤيكتوريا
YYQ|Churchill|تشرشل
YYR|Happy Valley-Goose Bay|جووس باي
YYT|St. John's|سانت جونز
YYU|Kapuskasing|كابوسكاسينج
YYY|Mont Joli|مونت چولي
YZF|Yellowknife|يلونايف
YZP|Sandspit|ساندسبت
YZR|Sarnia|سارنيا
YZS|Coral Harbour|كورال هاربور
YZT|Port Hardy|بورت هاردى
YZV|Sept-Iles|سيبت إيلس
YZY|Zhangye|زهانغي
YZZ|Trail|ترايل
ZAD|Zadar|زادار
ZAG|Zagreb|زغرب
ZAH|Zahedan|زاهدان
ZAL|Valdivia|ڤالديڤيا
ZAM|Zamboanga|زامبوانجا
ZAR|Zaria|زاريا
ZAT|Zhaotong|زهاوتونغ
ZAZ|Zaragoza|سرقسطة
ZBF|Bathurst|باثورست
ZBL|Biloela
ZBR|Chah-Bahar|شاه - بهار
ZCL|Zacatecas|زاكاتيكاس
ZCO|Temuco|تيموكو
ZEL|Bella Bella|بيلا بيلا
ZEM|East Main
ZER|Zero
ZFL|Zhaosu County
ZGI|Gods River|جدز ريفر
ZGS|Gethsemani|لا رومانيه
ZHA|Zhanjiang|زانچيانغ
ZHY|Zhongwei|زهونغ وى
ZIG|Ziguinchor|زيغينشور
ZIH|Ixtapa|إكستابا / زيهواتانيو
ZIX|Zhigansk|زيغانسك
ZKE|Kashechewan
ZKP|Zyryanka
ZLO|Manzanillo|مانزانيلو
ZMT|Masset|ماسيت
ZNE|Newman|نيومان
ZNZ|Zanzibar|زانزبار
ZOS|Osorno|أوسورنو
ZPB|Sachigo Lake|ساشيجو ليك
ZQN|Queenstown|كوينزتاون
ZQZ|Zhangjiakou|زهانغچياكو
ZRH|Zurich|زيورخ
ZRJ|Round Lake|راوند ليك
ZSA|San Salvador|سان سلفادور
ZSE|St Pierre de la Reunion
ZTH|Zakinthos|زاكينثوس
ZTM|Shamattawa|شاماتاوا
ZUH|Zhuhai|زوهاي
ZUM|Churchill Falls
ZVK|Savannakhet|سافانخت
ZWL|Wollaston Lake
ZYI|Zunyi|زوني
ZYL|Sylhet|سيلهت
ZZO|Zonalnoye
`;

let table: Map<string, [string, string?]> | undefined;
function rows() {
  if (table) return table;
  table = new Map();
  for (const line of TABLE.trim().split('\n')) {
    const [codes, en, ar] = line.split('|');
    for (const code of codes.split(' ')) table.set(code, [en, ar]);
  }
  return table;
}

/** "LHR" → "London"; undefined for a code that is not in the list. */
export function cityOf(code: string | undefined, locale: 'en' | 'ar'): string | undefined {
  const c = rows().get((code ?? '').toUpperCase());
  return c && (locale === 'ar' ? c[1] || c[0] : c[0]);
}

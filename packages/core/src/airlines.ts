/**
 * How each airline looks on the boarding passes in the flight results: its colours, its logo and its name.
 *
 * One airline per line: code, main colour, second colour ("-": none), logo, name. The main colour is dark enough for white
 * letters or light enough for dark ones. Logo: "=" the picture of the logo service fits; a number: it does, moved down by that
 * many percent of its height, because it does not sit in the middle; "x": the service still shows the airline that had this
 * code before, so the name is printed instead. The well-known airlines were set by hand, the others from their own logos.
 * An airline that is not listed gets GraceLink's colours and its name.
 */
const TABLE = `
01 100e0c 9e9e9d = JetHunter
0A e51d26 4161b6 = Emetebe Airlines
0B 29419b 55c6f3 = Blue Air
0E 2c56a2 - = Northwest
0G b5b4b4 - = Grumeti Air
0H 24427f - = Uzbekistan Express
0I 2b3176 95232f = Meraj Airlines
0L 3d486d - = Lodyssey
0M 273a7b - = Premier Airlines
0O 5993d9 bed9f3 = Air Ocean Airlines
0Q f3ad36 24427d = Hydro - Quebec
0R 3a5528 63c232 = Renegade Air
0S e20077 - = Sunday Airlines
0U e50e4a - = Speed train
0V 409ad2 - = VASCO
0X 2f61b6 100f0d = Air Excel
1I d1ab67 - = Varesh Airlines
2C e41d28 7b1c72 = SNCF
2D 1c2842 8cb6c6 = Eastern Airlines, LLC
2E 4868bb 9cacd7 = Smokey Bay Air, Inc.
2G 3e99bd ea1f29 = Angara Airlines
2H 00286a - +12 Eurostar
2I e70f1e 3f546e = Star Peru
2J 331415 - = Air Burkina
2K dd1e25 - = avianca airlines Ecuador
2L c8102e - = Helvetic Airways
2M 2a7b37 - = Maya Island Air
2P 2e3791 ed212c = PAL Express
2S c01e24 66686a = Southwind airlines
2U df2d1f 434242 = FlyKhiva
2V 2d729c - = Amtrak
2W 121e7e 649cf8 +11 World2Fly
2Z f7d10b 757475 = VOEPASS Linhas Aéreas
3C 2ea041 918e8f = Air Chathams
3E da3625 8d0f25 +31 Electra Airways
3F 29419a 4493d6 = FLYONE Armenia
3H e2280c 211d1d = Air Inuit
3K dd3200 909090 = Jetstar Asia
3L e7053f - = Air Arabia Abu Dhabi
3M b1b7b5 - = Silver Airways
3N 2858a6 afc1de = Airline Urga
3O e7053f - = Air Arabia Maroc
3R 30ae47 - = Divi Divi Air
3T e61623 264ba3 = Tarco Aviation
3U d91e25 - = Sichuan Airlines
3W 55be51 dd2b29 = Malawi Airlines
4C 1b0088 e8114b = LATAM Airlines Colombia
4E e70f1e - = Stabo Air Limited
4G 336fbf - = Gazpromavia
4K 100f0d - = Kenn Borek Air
4L 2062ee 131313 +24 OneClick
4N 3067ba - = Air North
4O 00b8f1 - = Air Montenegro
4Q 254791 63a5df = Safi Airways
4S dc2f31 264f6f = Red Sea Airlines
4V fc5003 0a0b0d = SkyUp Nistru
4W ad1c22 437bba = Warbelows Air
4Y 05365c fdb913 x Discover Airlines
4Z 273e80 e5212d = Airlink
55 e71537 25346d = Buta Airways
5B db2137 293a82 = Bassaka Air
5D 20335f - = Aeromexico Connect
5F 29419a 4493d6 = Fly One
5G cd2647 2b2d71 = Shirak Avia
5H f2531b - = Fly540
5J ffc20e 00539f = Cebu Pacific
5N f25458 3d2e87 = Smartavia
5O 2650a0 82d4f6 = ASL Airlines France
5P b48732 - +18 Pyramids Airlines
5Q f2d832 91a4b4 = BQB Lineas Aereas
5R 12100f - = Rutaca Airlines
5T cf193e 9fa9b0 = Canadian North
5U 1b2245 - = TAG Airlines
5W c6007e 2e3092 = Wizz Air Abu Dhabi
5Y 15182a f78d11 = Atlas Air
5Z bb263e 324c7f = CemAir
6A 181615 e59a30 = Armenia Airways
6B e41d25 212f56 = TUIfly Nordiс
6C 100f0d ee2824 = Air Timor
6E 001b94 8fb0e8 = IndiGo
6H 0072bc f58220 = Israir Airlines
6I 3365b9 - = Air Alsie
6J b8db16 787d6c = Solaseed Air
6K 2a3075 e81d2c +5 Air Anka
6N f48614 62c332 = Niger Airlines
6O 198371 232b5c = Iberojet
6R 0b2355 44ade2 +24 ALROSA
6U b91d24 - = Air Cargo Germany
6W 2b3a95 f6d906 = FlyBosnia
6Y f1512f 2a1414 = SmartLynx Airlines Estonia
7A c72328 000000 +33 Express Airline
7B 100f0d f2bd0e = Bees Airline
7C dd3100 - = Jeju Air
7E 2c7ba7 - = Sylt Air GmbH
7F c41b32 9da4a6 = First Air
7G 100f0d - = StarFlyer
7J 222351 eb2026 = Tajik Air
7K 283384 - = MetroJet
7L 264ba1 1f6832 = Silk Way West Airlines
7M 1d5027 9ec520 = MAYAir
7P 151e37 - = Air Panama
7Q 29419a 4493d6 = FlyOne Asia
7R d21e26 - = RusLine
7V 231f20 - = Federal Air
7W e31e22 3b94c3 = Windrose Airlines
7Y 986c0f 2b3786 = Mann Yadanarpon Airlines
86 181e3e 8e8268 = Up Israel
8B da1259 fbd21d = Transnusa
8D e70a3b 1b3460 = FitsAir
8E 412825 - = Bering Air
8F 46a639 - = STP Airways
8G d22027 - +25 Aero Dili
8H 27296e ed1d24 = BH Air
8J 51afe6 - = EcoJet
8L e61324 - = Lucky Air
8M 25509b - = Myanmar Airways International
8N 636060 40b93c = Regional Air
8P 222d60 - = Pacific Coastal Airlines
8T 6c1821 - = Air Tindi
8U 5ec3d4 100f0d = Afriqiyah Airways
8V 323133 - = Wright Air Service
8Z 3576c0 - = Congo Airways
9B c9b413 100f0d = AccesRail
9C 238551 514e4f = Spring Airlines
9D 223e72 e51a2e = Tian Jiao Airlines
9E d51c2d 1b3051 = Endeavor Air
9F 00286a - +12 Eurostar
9G d72027 f1c219 +11 Sun PhuQuoc Airways
9H bc1e24 fbc718 = Air Changan
9I c61c2e ef8e11 = Alliance Air
9J c41e25 262a6a = Dana Air
9K 2e4ba5 - = Cape Air
9M e22224 - = Central Mountain Air
9N 5b1025 - = Tropic Air
9P d5003c - x Fly Jinnah
9Q d3d3d3 223c72 = Caicos Express Airways
9R 3765ad eee211 = SATENA
9S 223368 - +25 Air Samarkand
9U 244ba6 ee293d = Air Moldova
9V ac1d22 545459 = Avior Airlines
9W f8a60e 141a33 = Jet Airways
9X 304478 8f9195 = Southern Airways Express
A0 005daa ee3224 = BA Euroflyer
A2 e70050 - = Animawings
A3 0a2b68 94a1d4 = Aegean Airlines
A4 f25c19 19b4d7 = Azimuth
A5 e41b31 - = HOP!
A6 d8193a 494d51 = Air Travel
A8 211d1d - = AeroLink
A9 1f3a7d d0112b = Georgian Airways
AA 0076d0 c30019 = American Airlines
AB 743bbc - = Bonza
AC d81f2a 2a2521 = Air Canada
AD 22305f 62c3d9 = Azul Airlines
AE 244a94 a59763 = Mandarin Airlines
AF 002157 ea1d26 = Air France
AG 3463b8 f2cd0e = Aruba Airlines
AH c8102e 00843d = Air Algerie
AI da0e29 be9965 +16 Air India
AJ 459fdc 55b536 = Aztec Airways
AK e42126 - = AirAsia
AM 0b2343 e2001a = Aeromexico
AP d91e25 1e3e31 = AlbaStar
AQ f57f16 211717 = 9 Air
AR 1574c2 - = Aerolineas Argentinas
AS 01426a 9fd0c5 = Alaska Airlines
AT c2002f 00743f = Royal Air Maroc
AU e7151d - = Austral Lineas Aereas
AV e2001a - = Avianca
AW e01d25 - = Africa World Airlines
AY 0b1560 8fb8e8 = Finnair
AZ 006643 ce2b37 = ITA Airways
B0 424752 85b2d4 = La Compagnie
B2 455cc7 - = Belavia
B3 eb681c f9cf08 = Bhutan Airlines
B4 292b31 - +12 BeOnd
B5 000000 - +24 BBN Airlines
B6 003876 8fb8e8 = jetBlue
B7 2eab47 - = Uni Air
B8 25478c f9d10a = Eritrean Airlines
B9 1e284f - = Iran Airtour
BA 075aaa eb2226 = British Airways
BB 213866 - = Seaborne Airlines
BC 28357b d7a615 = Skymark Airlines
BE 2f4788 78a3dc = Flybe
BF 2a4ea5 4eace5 = French Bee
BG 00694b da291c = Biman Bangladesh Airlines
BI ffcc00 1a1a1a = Royal Brunei Airlines
BJ 3977b1 f0b333 = Nouvelair
BK 414d9c ed5d29 = Okay Airways
BO 23366b ec2125 = BB Airways
BP 4fb3e9 5b5859 = Air Botswana
BR 007d3c ec5027 = EVA Air
BS 1f3a7d e31b23 = US-Bangla Airlines
BT b5cc18 1d2a5b = airBaltic
BU e41b24 - = flyCAA
BV 0c0243 - = Toki Air
BW 6d2073 - = Caribbean Airlines
BX 282b70 - = Air Busan
BY 1c78c0 e30613 = TUI Airways
BZ 27439a 7996d4 = Blue Bird Airways
C2 1b3932 ed0a90 = CEIBA Intercontinental
C3 2a3a45 f8b00d = Trade Air
C4 c91e25 252e64 = Conquest Air, Inc.
C6 364ca7 191716 = Centrum Air
C7 5b226d - = Cinnamon Air
CA d81e28 15191c = Air China
CC 293173 b9a56e = Air Atlanta Icelandic
CD d81e05 ffc61e +22 Corendon Dutch Airlines
CE bb212d 959393 = Chalair Aviation
CG 3c3839 666868 = PNG Air
CI 1e254f ed3e6b = China Airlines
CJ 075aaa eb2226 = BA Cityflyer
CK e7151d 202e5a = China Cargo Airlines
CL 05164d ffad00 = Lufthansa CityLine
CM 005697 c8a45d = Copa Airlines
CN e7141d - = Grand China Air
CO 264b9e - = Cobalt Air
CP e70f1e 100f0d = Compass Airlines
CQ c18e1b 100f0d = Coastal Aviation
CU 36429d d71e25 = Cubana
CV d51e25 100f0d = Cargolux
CX 006564 a3a8ad = Cathay Pacific
CY 0a4f9e f5a800 = Cyprus Airways
CZ 00508f ed1b2f +16 China Southern Airlines
D2 233266 - = Severstal Air Company
D3 1a863e - = Daallo Airlines
D4 1e174b 57b9e8 = Georgian Wings
D7 e42126 - = AirAsia X
D8 d81939 003f59 = Norwegian Air Sweden
DD 100f0d fbc909 = Nok Air
DE e6a600 1f3a7d = Condor
DG 4a64ab 3b8c70 = Cebgo
DI 1f3a35 8fc7a0 x Marabu Airlines
DJ ea0000 000000 = Air Djibouti
DL 003366 e01933 = Delta Air Lines
DM 42276e fbc10e = Arajet
DP 14a0e6 addef6 = Pobeda
DQ 03498c ec2e23 = Alexandria Airlines
DR e71123 f89b83 = Ruili Airlines
DS ff6600 - = easyJet
DT f47216 100f0d = TAAG Angola
DV e31b23 f9b000 = SCAT
DW c3a23a - +25 Shohin Airlines
DX d41e27 2f9e65 = DAT
DY d81939 003f59 = Norwegian Air Shuttle
DZ 672691 f47216 = Donghai Airlines
E2 1a192b 005055 = AirHaifa
E4 4096d3 - = Enter Air
E5 e7053f - = Air Arabia Egypt
E6 8f174f c8c4c3 +8 Eurowings (Malta)
E7 353333 d6d6d4 = Equaflight
E9 3a9e8c 262e66 = Iberojet
EB 77369a 62bf31 = Wamos Air
EC ff6600 - = easyJet
ED 383435 - = AirExplore
EH 254892 46b5cf = ANA Wings
EI 00725f 8cc63f = Aer Lingus
EK d71921 c5a253 = Emirates
EL 007cb1 4d4d4d = Ellinair
EN 059dab 151d26 = AirDolomiti
EP 94d7f6 414042 = Iran Aseman Airlines
EQ 50b9ec 222d62 = TAME
ER 3ba196 - = SereneAir
ET 006b3f fcb514 = Ethiopian Airlines
EU c2262d f79610 = Chengdu Airlines
EV c4202c 4e5358 = ExpressJet
EW 97014a 00a1de = Eurowings
EX dd1e25 - = avianca express
EY bd8b13 3d3935 = Etihad Airways
EZ 231f20 - = Sun-Air
F0 de1d29 231f20 = Fly Jordan
F2 998720 - = Safarilink Aviation
F3 4c2b6c c0df14 = flyadeal
F4 254aa0 f36b17 = Air Flamenco
F6 e02127 2a3b8f = Fly2Sky
F7 181d38 - = iFly
F8 231f20 - = Flair Airlines
F9 00693c 8fc7a0 = Frontier Airlines
FA e10085 4595d7 = FlySafair
FB 1f3a7d 00966e = Bulgaria Air
FC 177bb1 153c62 +27 Link Airways
FD e42126 - = Thai AirAsia
FG 455fb5 8999d0 = Ariana Afghan Airlines
FH f68b1f 0055a4 +14 Freebird Airlines
FI 0b2a4a ffb81c = Icelandair
FJ 6b4a34 b98d5a = Fiji Airways
FL 06a0dd - +14 Fly Lili
FM df1839 - = Shanghai Airlines
FN 231f20 - = Fastjet Zimbabwe
FO f9b80c - = Flybondi
FR 073590 f1c933 = Ryanair
FS a31934 21295a = FlyArystan
FT d4410b 294981 = FlyEgypt
FU d91e25 231f20 = Fuzhou Airlines
FV de1c2c - = Rossiya Airlines
FW e40074 212c5a = Ibex Airlines
FX 5d268f 929393 = FedEx
FY ef531b facd08 = Firefly
FZ 1f5ca9 f58216 = flydubai
G2 1a2045 - = GullivAir
G3 f25d1e cdcdc7 = Gol Transportes Aéreos
G4 2d65b1 f68c15 = Allegiant Air
G5 284196 231f20 = China Express Airlines
G6 2a3c98 f0a110 = Fly Arna
G9 e0143c - = Air Arabia
GA 1f4a8a 348fa0 = Garuda Indonesia
GD 002745 df6420 = Nexus Airlines
GE 231f20 - = LIFT Airline
GF 9a8a56 19181d = Gulf Air
GJ e41a23 231f20 = Loong Air
GK dd3100 171413 = Jetstar Japan
GL c51c30 - = Air Greenland
GM e7111e 49a4e0 = Chair Airlines
GP 151f23 - = APG Airlines
GQ 253d7a - = Sky Express Greece
GR 1c2f4e - = Aurigny
GS e61723 - = Tianjin Airlines
GU dd1e25 - = avianca Guatemala
GV 333075 b2996c = Grant Aviation
GW 192e28 a66521 = GetJet Airlines
GX e41a23 - = GX Airlines
GY 231f20 e51152 = Colorful Guizhou Airlines
GZ 2d78bd ef219b = Air Rarotonga
H1 274394 - = Hahn Air
H2 502780 59c251 = Sky Airline
H4 1f3b66 f78d17 = HiSky Europe
H5 02391f - = CM Airlines
H6 3bad3d e72c22 = European Air Charter
H7 1f3b66 f78d17 = HiSky
H8 502780 58c151 = Sky Airline Peru
H9 e0a800 c8102e = Himalaya Airlines
HA 413691 ce0c88 = Hawaiian Airlines
HB 00729f 22bcb9 +19 Greater Bay Airlines
HC d61e25 f9d705 = Air Senegal
HD 100f0d - = Air Do
HF 1c4a2b e26a27 = Air Cote D'Ivoire
HG e01049 - = Niki
HH 29376d - = Qanot Sharq
HI 6e217f - = Papillon Airways
HJ ae1454 - +18 Humo Air
HK 26469a fab70c = Skippers Aviation
HM 006b3f d62828 = Air Seychelles
HN 081d4d e3530f +8 Heston Airlines
HO 501128 9d165d = Juneyao Airlines
HR 274394 - = Hahn Air
HU d8141c f9c80e = Hainan Airlines
HV 00d66c 0b2a4a = Transavia
HW 23385c f05130 = North-Wright Airways
HX e41a23 0f0e0c = Hong Kong Airlines
HY 1f4fae fcce28 = Uzbekistan Airways
HZ 1e2f50 - = Aurora
I2 d7192d fabe00 = Iberia Express
I3 d41e25 263c71 = ATA Airlines
I5 ff6423 - = AIX Connect
I6 cb151b - = IRYO
I8 231f20 ed1c24 +27 Izhavia
IA 23421e - = Iraqi Airways
IB d7192d fabe00 = Iberia
ID 8c1c3b c5a253 = Batik Air
IE 2959a9 131210 = Solomon Airlines
IF e11d25 - = Fly Baghdad
II 2e3394 4aaae5 = IBC Airways
IJ 2a9b41 - = Spring Japan
IK e32216 2c358d = Air Kiribati
IL 1f2253 ed1c24 = Trigana Air Service
IN 2b2844 ed2435 = NAM Air
IO 3d6aec 44484c = IrAero
IQ e11727 - = Vietjet Qazaqstan
IR 202b4d - = Iran Air
IS 262f69 ec1c27 = Sepehran Airlines
IT 4a4c4a f59418 = Tigerair Taiwan
IU ce9a65 - = Super Air Jet
IW e70f1e - = Wings Air
IX d83800 10a5a0 = Air India Express
IY 154281 - = Yemenia
IZ 1c3f94 e31b23 = Arkia
J2 0b3a75 48b3c7 = Azerbaijan Airlines
J3 e60447 100f0d = Northwestern Air
J4 29156e d9261d x Badr Airlines
J5 1c2b50 - = Alaska Seaplanes
J8 946f00 2a59ae = Berjaya Air
J9 409fcd - = Jazeera Airways
JA 153e69 9e202d +14 JetSmart
JB 273876 - = Helijet
JC e21d25 231f20 = Japan Air Commuter
JD e41a23 - = Beijing Capital Airlines
JH d71f25 - = Fuji Dream Airlines
JI e31d25 2a3b97 = Armenian Airlines
JJ 1b0088 e8114b = LATAM Airlines Brasil
JL c8000a 211c1d = Japan Airlines
JM e10682 - = Jambojet
JO 203760 f6b40b = Jonika Airlines
JP 00539f f5a800 = Adria Airways
JQ ff5115 3d4950 = Jetstar
JR dfaf14 243d79 = Joy Air
JS 3f6a86 - = Air Koryo
JT d6172a - = Lion Air
JU 0c4076 d0112b = Air Serbia
JV 78132b d44c29 = Bearskin Airlines
JX 916842 3b3f46 = STARLUX Airlines
K1 0348d9 ff6c00 = SkyFru
K3 242e60 - = Taquan Air
K4 2a2827 71542d = Kalitta Air
K6 c88726 45204e = Air Cambodia
K7 283073 aaa7b7 = Mingalar
K8 151937 - = Kan Air
K9 007236 939598 +16 TezJet
KA 2b3a91 51b0e6 = Aero Nomad Airlines
KB e71623 - = Drukair
KC 0a7f7a c5a253 = Air Astana
KD 2f4e8d b81d23 = Kalstar Aviation
KE 051766 9ec3e6 +23 Korean Air
KI 57bbe7 2a3b6a = SKS Airways
KK d24100 5b2d8e x Leav Aviation
KL 00a1de ffffff = KLM
KM c8102e 8a8d8f +12 KM Malta Airlines
KN e70f1f - = China United Airlines
KP 2c1414 f58114 = ASKY Airlines
KQ c8102e 1f1f1f = Kenya Airways
KR 272b65 ea1d27 = Cambodia Airways
KT e5171a - = AirAsia Cambodia
KU 1f3a7d 52afe6 = Kuwait Airways
KV 2650a5 489edc = KrasAvia
KX 26458d c41c2f = Cayman Airways
KY bd1d27 - = Kunming Airlines
KZ 343b82 - = Nippon Cargo Airlines
L2 235728 b8c515 = Lynden Air Cargo, LLC
L6 41b93c ed1d24 = Mauritania Airlines
L9 1c2f42 e41d25 = Lumiwings
LA 1b0088 e8114b = LATAM Airlines
LB bf1e25 6db255 = Bul Air
LD e41931 - = AHK Air Hong Kong Limited
LG 00a1de d6172a = Luxair
LH 05164d ffad00 +24 Lufthansa
LJ 781446 52afe6 = Jin Air
LK b21d23 284197 = Lao Skyway
LM e32224 100f0d = Loganair
LN 191613 bc9f4b = Libyan Airlines
LO 11397e b7c3dc = LOT Polish Airlines
LP 1b0088 e8114b = LATAM Airlines Peru
LQ 1a817b 83c74d = Lanmei Airlines
LR c7193c 27408b = avianca airlines Costa Rica
LS e30613 ffd200 = Jet2
LU 1b0088 e8114b = LATAM Airlines Chile
LW e41441 - = Lauda Europe
LX d52b1e - = SWISS
LY 0b2a6f 8fb8e8 = EL AL
M0 2c2a73 4e86cd = Aero Mongolia
M5 231f20 - = Kenmore Air
M8 2b59af 4fb0e7 = SkyJet Airlines
M9 21255b ed1d25 = Motor Sich Airlines
MB 313492 - = MNG Airlines
MD 2f8238 7b192c = Air Madagascar
ME 00734f cf1841 = Middle East Airlines
MF 4595d7 - = Xiamen Airlines
MG f25c19 - = Eznis Airways
MH 0b2f6b eb1d27 = Malaysia Airlines
MI 232e63 329783 = SilkAir
MJ d81575 2f2e2f = Myway Airlines
MK d6172a 1b2a6b = Air Mauritius
MM aa35a1 - = Peach
MN 214090 6595ea +32 Asman Airlines
MO ecb00f 172440 = Calm Air
MP e41d29 1e355d = Martinair
MQ e70e25 15356e = Envoy Air
MR 8c198f - = Hunnu Air
MS 0f2752 c49a3a = EgyptAir
MU 262e6a e32025 = China Eastern
MV 274da1 fbc40b = Air Mediterranean
MX 051833 1f74df = Breeze Airways
MY 94161a d9ab5d +19 AirBorneo
MZ 474445 - = Amakusa Airlines
N0 273f7e - = Norse Atlantic Airways
N4 cf1d2c 0f0e0c = Nordwind Airlines
N7 222d3d - = NORRA
N8 2751a8 - = National Airlines
NC e7111e - = Northern Air Cargo
NF dd1f27 - = Air Vanuatu
NH 13448f 46b5cf = All Nippon Airways
NI 2a2827 8ad026 = Portugalia Airlines
NK ffec00 1a1a1a = Spirit Airlines
NL 22255f 696521 = Shaheen Air
NN e5191a - = VIM Airlines
NO db1e25 - = Neos
NP a9995f 27468d = Nile Air
NQ 2e4095 - = Air Japan
NR 2c388c - = Manta Air
NS e12323 306ab7 = Hebei Airlines
NT 40b43c - = Binter Canarias
NU e41a23 31231c = Japan Transocean Air
NX 264084 ec1d27 = Air Macau
NY 2b54ab - = Air Iceland Connect
NZ 1c1c1c 8a8d8f = Air New Zealand
O6 dc1e25 - = Avianca Brazil
O7 2d4299 - = Orenburzhye
OA 0b3a75 e31b23 = Olympic Air
OB 0d2b60 d6430d = Boliviana de Aviación
OC 1d1f26 26579d = Oriental Air Bridge
OD d6172a - = Batik Air Malaysia
OE 29419a 4493d6 = Fly One (Romania)
OG e7102f - = PLAY
OI 3b3b99 - = Hinterland Aviation
OJ 702283 - +8 NyxAir
OK 0b2f6b e2001a = CSA Czech Airlines
OL 2b5aaf ee2336 = Samoa Airways
OM 264da4 - = MIAT Mongolian Airlines
ON 4093d5 - = Nauru Airlines
OO 2550a0 bf2534 = SkyWest Airlines
OQ df1d26 4fa7e1 = Chongqing Airlines
OR e8122b 81b3e4 = TUIfly Netherlands
OS d8121b 505155 = Austrian Airlines
OU 0b3c7e e2001a = Croatia Airlines
OV 017895 c3d600 x SalamAir
OW e61623 - = Skyward Airlines
OX e71624 2e3591 = Orient Thai Airlines
OZ e5142f 5e6a70 = Asiana Airlines
P0 2a3d9b - = Proflight Zambia
P2 100f0d e91e28 -21 AirKenya
P3 112855 - = Porter Airlines
P4 334da4 be2e23 = Air Peace
P5 5c41a3 - = Wingo
P6 1f1f20 4fb1d4 = Pascan Aviation
P9 34a03e - = APA Guam
PA 38418c bcbcbc +16 Airblue
PB 283776 f8990f = PAL Airlines
PC e31f26 fdb913 +8 Pegasus Airlines
PD 13294b 9fb7d3 = Porter Airlines Canada
PE 97989a - = People's
PG 3758a2 e72530 = Bangkok Airways
PI 244b96 - = Polar Airlines
PJ e7111e 2b3188 = Air Saint Pierre
PK 0a5a36 c7a35a = Pakistan International Airlines
PL 86740a 25341c = Southern Air Charter
PM 324598 - = Canaryfly
PN e71822 - = West Air
PO 254893 - = Polar Air Cargo Worldwide, Inc.
PQ 100f0d - = SkyUp Airlines
PR 0b3a8f e31b23 = Philippine Airlines
PS 00a1de ffd200 = UIA
PU 1b364f ef2f23 = Plus Ultra Lineas Aereas
PV 26366c f8c00c = St Barth Commuter
PW 385623 f9a518 = Precision Air
PX 6f1e4c - = Air Niugini
PY e71335 - = Surinam Airways
Q2 d01748 - = Maldivian
Q3 f3651a 4fafe6 = Anguilla Air Services
Q4 007680 - +17 Euroairlines
Q5 f08214 902f1e = 40-Mile Air
Q6 232121 881b84 = Volaris Costa Rica
Q9 67c530 - = Green Africa Airways
QB e2222c - = Qeshm Air
QC 235f2d be2026 = Camair-Co
QD e51723 752151 = JC International Airlines
QF e0001b 3d4950 = Qantas
QG 6cb33f 1f1f1f = Citilink
QH 245294 55b742 = Bamboo Airways
QI f05e19 1b4f35 = Ibom Air
QJ f9a711 141b36 = Jet Airways Inc.
QK e61121 f7bf0c = Air Canada Express
QL 31b341 f8db05 = LASER Airlines
QM be2523 162843 = Monacair
QN 9b182e - = Skytrans Australia
QP ff6a00 5b2d8e = Akasa Air
QQ 20335f - = Alliance Airlines
QR 5c0632 a3a8ad = Qatar Airways
QS e2001a 0b2f6b = SmartWings Czechia
QU de9115 535258 -9 Skyline Express Airline
QV 4cb238 2e55aa = Lao Airlines
QW ce2335 111636 +9 Qingdao Airlines
QZ e42126 - = Indonesia AirAsia
R0 cb2025 - = Sapsan
R2 284aa5 479ddc = Transair Senegal
R3 335db2 - = Yakutia Airlines
R5 e51b2b 224b88 = Jordan Aviation
R6 d41e27 2f9e65 = DAT LT
R8 0348d9 ff6c00 = Sky Fru
RA 0b3a8f d6172a = Nepal Airlines
RB 2d4da6 - = Syrian Air
RC 295aa7 - = Atlantic Airways
RE a36723 212121 +28 Airhub Airlines
RF 202b4a f6aa36 = Aero K
RG 25548d bfb698 = Rotana Jet
RI 4a4c4a f59417 = Tigerair Mandala
RJ 916f2d c8102e = Royal Jordanian
RK 073590 f1c933 = Ryanair UK
RL 585865 ed1b27 = Royal Flight
RM 2a3c98 - = Air Dilijans
RO 0b4a8f e2001a = Tarom
RQ 2a4ea8 f57f1d = Kam Air
RR f5ce0f 13110f = Buzz
RS 42be92 - = Air Seoul
RT 26386e e30016 = UVT Aero
RU 35499b - = AirBridgeCargo
RV a01832 - = Air Canada Rouge
RW e71925 edbb11 = Royal Air Philippines
RX 4a2a82 c3b1e1 x Riyadh Air
RY 274597 231f20 = Jiangxi Air
RZ 214175 ac1e23 = SANSA
S0 e6162b 20234c = Aerolineas Sosa
S2 f9a70f 141a34 = JetLite
S4 1d2f57 1081bb = Azores Airlines
S6 e2241f - = Sunrise Airways
S7 97d700 d0112b = S7 Airlines
S8 f25d1c - = Sounds Air
SA 1b2a6b e03c31 = South African Airways
SB 25458a e63221 = Aircalin
SC 29296a - = Shandong Airlines
SD 2b2c79 - = Sudan Airways
SE 88036a 000000 +12 Sky Vision Airlines
SF 223163 7bb82b = Tassili Airlines
SG d8141c ffcf01 = SpiceJet
SH fad418 243f7a = Sharp Airlines
SI 233a6f - = Blue Islands
SJ 292a6c 666821 = Sriwijaya Air
SK 1f3aa6 b0bfde = SAS
SL d6172a - = Thai Lion Air
SM 36235e f47216 = Air Cairo
SN 00235f e2001a = Brussels Airlines
SP 213665 3c8fcb = SATA Air Azores
SQ 00266b f99f1c = Singapore Airlines
SR 151616 8a8a8a = SundAir
SS 252b5f - = Corsair International
SU 0b3a75 f07d1c +28 Aeroflot
SV 006a35 c9b27c +8 Saudia
SW 224580 - = Air Namibia
SY f16e27 274991 = Sun Country Airlines
SZ 1e1a3b efa80f = Somon Air
T0 dd1e25 - = Avianca Peru
T3 263d7f ee2824 = Eastern Airways
T5 0a862c - = Turkmenistan Airlines
T6 452b83 449bd5 = AirSWIFT
T7 464344 83c1e0 = Twin Jet
TA dc1e25 - = avianca airlines El Salvador
TB e8122b 81b3e4 = TUI fly Belgium
TC 2d5bb1 3dab5f = Air Tanzania
TD ab6300 5aa1dd = Tbilisi Airways
TF b0b0ae 388dbb = BRA
TG 37286c fbc708 = THAI Airways
TI 6d6b6b 44b0ca = Tailwind Airlines
TJ 221e1f - = Tradewind Aviation
TK c8102e 232b69 = Turkish Airlines
TL 23396d - = Airnorth
TM e7111e 272b71 = Air Mozambique
TN 3474c3 bfd3ed = Air Tahiti Nui
TO 00b140 0b2a4a = Transavia France
TP d7182a 7ac143 = TAP Air Portugal
TQ 3871c1 f0b81e = Tandem Aero
TR ffe600 1a1a1a = Scoot
TS 00a3e0 ffffff = Air Transat
TU c8102e - = Tunisair
TV e01d25 5db633 = Xizang Airlines
TW ca2724 6ca62e = T'way Air
TX 28409e 1081ce = Air Caraibes
TY f6a50e 365eb4 = Air Caledonie
U2 ff6600 - = easyJet
U4 2d50aa c59f1c = Buddha Air
U5 fc5003 0a0b0d = SkyUp MT
U6 1f4fae e31b23 = Ural Airlines
U7 0b3391 ba0300 = Tashkent Air
U8 f57627 2e468e = Tus Airways
U9 3ba95c eb1d2b = Tatarstan Airlines
UA 0033a0 6db2e8 = United Airlines
UB f9ad0c 502513 = Myanmar National Airlines
UD 324078 ccb681 +8 UR Airlines
UE 318361 484545 = Ultimate Jet
UG e61a23 - = Tunisair Express
UH e30613 - +12 Silk Avia
UI 3e2c8c a99e79 = Auric Air
UJ 282d6a f58815 = AlMasria Universal Airlines
UK 4b1f4b b08d57 = Vistara
UL 264696 d91740 = SriLankan Airlines
UM 242121 - = Air Zimbabwe
UN 0074b3 b1b1b1 = United Nigeria Airlines
UO e70f1e 672290 = HK Express
UP 3367ad f25c3e = Bahamasair
UQ cb127b 221e1f = Urumqi Air
UR 100f0d fad318 = Uganda Airlines
UT 00539f f58220 +18 Utair
UU 202849 4398d0 = Air Austral
UX 3c6bbd - = Air Europa
V0 e02c02 - = Conviasa
V3 35aa7e - = Carpatair
V5 2e2d2d e03b21 = Aerovias DAP
V7 3e1e20 e01937 = Volotea
VA d6172a 5c2d91 = Virgin Australia
VB 3eb13d e22426 = Viva Aerobus
VE 2b409b f36318 = Clic
VF 068dfa 072348 = AJet
VG 3b76aa a6aecb = VLM Airlines
VH ca1e25 1c204c = Viva Air Colombia
VJ e0141c ffd200 = VietJet Air
VL 05164d ffad00 = Lufthansa City Airlines
VM c80001 1a1a1a x Max Air
VN 0f5f94 cb951a = Vietnam Airlines
VP 4fa4df 595b5f = Villa Air
VQ d33e21 3177ae = Novoair
VR 3554ad - = Cabo Verde Airlines
VS da0630 61126b = Virgin Atlantic
VT e71623 - = Air Tahiti
VU 0066b3 ffc80b +21 Vietravel Airlines
VW 253c77 - = Aeromar
VX e0183b 100f0d = Virgin America
VY ffcc00 4d4d4f = Vueling
VZ e22225 - = Thai Vietjet Air
W2 292829 - = FlexFlight
W3 274085 909196 = Arik Air
W4 c6007e 2e3092 = Wizz Air Malta
W5 1a4343 - = Mahan Air
W6 c6007e 2e3092 = Wizz Air
W8 e8132b 100f0d = Cargojet Airways Ltd.
W9 c6007e 2e3092 = Wizz Air UK
WA 5aa1dd - = KLM Cityhopper
WB 00539f fcd116 = RwandAir
WE 0023cc - +28 Parata Air
WF 00712f 8fc7a0 = Widerøe
WG db3300 - = Sunwing Airlines
WI bdbcbd - = White Airways
WJ 203c68 9d1b2d = JetSmart Argentina
WK c8102e - = Edelweiss Air
WM cf1e26 - = Winair
WN 304cb2 ffbf27 = Southwest Airlines
WO dd0e91 - = Swoop
WR 234480 3bb19a = WestJet Encore
WS 00538a 44c8b5 = WestJet
WT be2537 264897 = Swiftair
WV d41f29 211d1d = FlyNamibia
WW 95178d - = WOW Air
WX e61121 - = Cityjet
WY ae944b - = Oman Air
WZ e51b32 45464c = Red Wings
X1 274394 - = Hahn Air Technologies
X3 1c78c0 e30613 = TUI fly Deutschland
X5 3576c3 - = Air Europa Express
X9 034da0 0094d8 +14 Avion Express Lithuania
XC e61925 - = Corendon Airlines
XE c4202c 4e5358 = JSX Air
XF 3677c0 - = Vladivostok Air
XG 27418c ee4b23 = SunExpress Deutschland
XJ e4231a - = Thai AirAsia X
XK 3653ab - = Air Corsica
XL 1b0088 e8114b x LATAM Airlines Ecuador
XN 2755a2 cba240 = XpressAir
XP 492a91 facb07 = Avelo Airlines
XQ f9b000 d0112b = SunExpress
XR e51927 - = Corendon Airlines Europe
XU 22265f 2b963f = African Express Airways
XY 2fae9f c4d82e = flynas
XZ 338039 da242f = AeroItalia
Y1 53c5f0 414042 = Travel Technology Interactive SA
Y2 ce202c 232c58 +24 Air Century
Y4 232121 881b84 = Volaris
Y5 b0b0ae 388dbb = Hayways
Y7 3b389a - = NordStar
Y8 e7111e - = Suparna Airlines
YB 202c58 f5df0d = Harbour Air Seaplanes
YC 1d5e9a - +19 Yamal Airlines
YE 5e2580 e88515 = YANAIR
YK 4690d4 29296a = Avia Traffic Company
YL 305fb1 b2b4b4 = Libyan Wings
YM 2a56ad - = Montenegro Airlines
YN 231f20 - = Air Creebec
YO e41c22 - = Heli Air Monaco
YP 262c50 ef552d +29 Air Premia
YQ 485253 e52024 = TAR México
YT 286b31 f1a30f = Yeti Airlines
YU 0c51bb 78d7dd = EuroAtlantic Airways
YV fcd313 632390 = Mesa Airlines
YW 3667ba db2425 = Iberia Regional by Air Nostrum
Z0 20417c - = Norse Atlantic UK
Z2 e42126 - = Philippines AirAsia
Z6 3058af - = Dniproavia
Z7 e61121 2eab48 = Amaszonas Uruguay
Z8 e61121 2eab48 = Amaszonas
ZA 94c623 2f55ae = Sky Angkor Airlines
ZB e41f26 121110 = Air Albania
ZD e41e22 f5957b = EWA Air
ZE d31846 - = Eastar Jet
ZF c61e2a 193452 = AZUR Air
ZG 1b1918 309c74 = ZIPAIR
ZH be202c 100f0d = Shenzhen Airlines
ZI 2b4486 - = Aigle Azur
ZK 1b2449 ab1935 = Great Lakes Airlines
ZL f26a17 234988 = Rex - Regional Express
ZM a81c22 - = Air Manas
ZO 3c70bf c2a760 = Zagros Airlines
ZP 0037a2 cd1025 +13 Paranair
ZQ a72f42 f7cc39 = German Airways
ZW 15356f - = Air Wisconsin
ZX e70c26 2a2521 = Air Canada Express
`;

export interface AirlineLook {
  name: string;
  /** main colour, the letters on it, second colour (a light tint of the first for an airline that has only one) */
  color: string;
  ink: string;
  accent: string;
  /** false: no right picture, print the name */
  logo: boolean;
  /** percent of the picture's height to move the logo down */
  shift?: number;
}

const DARK_INK = '#0b1124';
const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const tint = (hex: string) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * 0.55 + 255 * 0.45).toString(16).padStart(2, '0')).join('');
/** Contrast of two colours as in the accessibility rules (WCAG): 1 to 21, readable text needs 4.5. */
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

let table: Map<string, string> | undefined;
const rows = () => (table ??= new Map(TABLE.trim().split('\n').map((l) => [l.slice(0, 2), l.slice(3)])));

export const airlineCodes = () => [...rows().keys()];

/** The looks of the airlines of these offers, by code: what a page needs to draw them. */
export function airlineLooks(offers: { airline?: string; return_airline?: string }[]): Record<string, AirlineLook> {
  const looks: Record<string, AirlineLook> = {};
  for (const o of offers) for (const code of [o.airline, o.return_airline]) { const look = code && !looks[code] && airlineLook(code); if (look) looks[code] = look; }
  return looks;
}

export interface Carrier { code?: string; name?: string }

/**
 * Who really flies, when it is not the airline of the ticket on every flight: "Iberia", or "British Airways, Qatar Airways"
 * with a change of planes. Passengers have to be told before they book. A flight without a carrier counts as the airline's own.
 */
export function operatedBy(airline: Carrier, flights: Carrier[]): string | undefined {
  const own = (c: Carrier) => (c.code && airline.code ? c.code === airline.code : !c.name || c.name === airline.name);
  if (flights.every(own)) return undefined;
  return [...new Set(flights.map((c) => (own(c) ? airline : c)).map((c) => c.name || airlineLook(c.code)?.name || c.code).filter(Boolean))].join(', ');
}

export function airlineLook(code?: string): AirlineLook | undefined {
  const m = /^(\w{6}) (\w{6}|-) (\S+) (.+)$/.exec(rows().get((code ?? '').toUpperCase()) ?? '');
  if (!m) return undefined;
  const color = `#${m[1]}`;
  return {
    name: m[4], color, ink: contrast(color, '#ffffff') >= 4.5 ? '#ffffff' : DARK_INK, accent: m[2] === '-' ? tint(color) : `#${m[2]}`,
    logo: m[3] !== 'x', ...(Number(m[3]) ? { shift: Number(m[3]) } : {}),
  };
}

from pathlib import Path
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.colors import HexColor
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib.enums import TA_LEFT
from pypdf import PdfReader, PdfWriter
ROOT=Path(__file__).resolve().parents[2]
for name,file in [('Arial','Arial.ttf'),('ArialBold','Arial Bold.ttf')]:
 pdfmetrics.registerFont(TTFont(name,'/System/Library/Fonts/Supplemental/'+file))
body=ParagraphStyle('body',fontName='Arial',fontSize=10.4,leading=14.5,textColor=HexColor('#23344D'),spaceAfter=9)
heading=ParagraphStyle('h',parent=body,fontName='ArialBold',fontSize=13,leading=17,spaceBefore=10,spaceAfter=8)
title=ParagraphStyle('t',parent=heading,fontSize=23,leading=28,textColor=HexColor('#153454'),spaceAfter=12)
items=[]
def p(text,style=body):items.append(Paragraph(text,style))
p('IDEASOL / DOTACJE',heading)
p('Jak podpisać dokumenty PME2',title)
p('Przydomowe Magazyny Energii — część 2',heading)
p('Dokumenty znajdują się w Twoim folderze na firmowym OneDrive. Otwórz link otrzymany e-mailem i wpisz hasło przesłane osobnym SMS-em. Pobierz trzy pliki PDF oraz tę instrukcję. Hasło zabezpiecza dostęp do folderu — nie jest hasłem do podpisu elektronicznego.')
p('1. Sprawdź pakiet i przygotuj załączniki',heading)
p('Pakiet zawiera pełnomocnictwo, protokół odbioru oraz oświadczenie DNSH. Przed podpisaniem sprawdź dane we wszystkich trzech dokumentach. W razie pomyłki napisz na <b>dotacje@ideasol.pl</b>.')
p('Dodatkowo przygotuj: <b>potwierdzenie, że rachunek bankowy należy do Ciebie</b> (np. zaświadczenie lub wyciąg — kwoty i salda możesz zasłonić) oraz <b>zaświadczenie OSD o przyłączeniu magazynu energii</b>.')
p('2. Wybierz jeden sposób podpisania całego pakietu',heading)
p('<b>Podpis elektroniczny:</b> podpisz wszystkie trzy dokumenty podpisem kwalifikowanym albo zaufanym. W tym wariancie instrukcja IdeaSol nie wymaga notarialnego poświadczenia podpisu na pełnomocnictwie. Podpisane pliki odeślij na <b>dotacje@ideasol.pl</b>.')
p('<b>Podpis własnoręczny:</b> wydrukuj dokumenty i podpisz je ręcznie. Podpis na pełnomocnictwie wymaga poświadczenia notariusza. Dokumenty prześlij zgodnie z ustaleniami z opiekunem: oryginały na adres <b>IdeaSol Sp. z o.o., ul. Złota 23/101, 25-015 Kielce</b> lub skany na <b>dotacje@ideasol.pl</b>.')
p('3. Podpis zaufany — rozpoczęcie',heading)
p('Po pobraniu plików wejdź na stronę:<br/><link href="https://podpis.gov.pl/podpisz-dokument-elektronicznie" color="#087A65">https://podpis.gov.pl/podpisz-dokument-elektronicznie</link>')
p('Na kolejnych stronach znajdziesz zrzuty ekranu z instrukcji IdeaSol. Zacznij od kroku 3 — dodania plików. Po zakończeniu pobierz podpisane dokumenty i odeślij je na dotacje@ideasol.pl.')
first=ROOT/'tmp/dotacje/instruction-first.pdf';first.parent.mkdir(parents=True,exist_ok=True)
SimpleDocTemplate(str(first),pagesize=(595.28,841.89),leftMargin=44,rightMargin=44,topMargin=35,bottomMargin=35).build(items)
assert len(PdfReader(first).pages)==1
original=next(Path('/Users/mateusz/Downloads').glob('Instrukcja podpisania*pdf'))
out=PdfWriter();out.add_page(PdfReader(first).pages[0])
for page in PdfReader(original).pages[1:]:out.add_page(page)
out.add_metadata({'/Title':'IdeaSol — instrukcja podpisania dokumentów PME2','/Author':'IdeaSol'})
with (ROOT/'assets/grants/pme2/04-Instrukcja-podpisania.pdf').open('wb') as f:out.write(f)
print('Instruction PDF: 4 pages')

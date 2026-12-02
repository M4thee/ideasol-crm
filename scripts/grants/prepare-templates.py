"""Compile reviewed PME2 templates. Only document.xml text slots are changed."""
from pathlib import Path
from copy import deepcopy
from lxml import etree as E
import zipfile, hashlib, json, glob
ROOT=Path(__file__).resolve().parents[2]
OUT=ROOT/'assets/grants/pme2'; OUT.mkdir(parents=True,exist_ok=True)
NS={'w':'http://schemas.openxmlformats.org/wordprocessingml/2006/main'}
W='{'+NS['w']+'}'
SOURCES={'dnsh':'WZOR_oswiadczenie*PME*docx','pelnomocnictwo':'WZOR_Pelnomocnictwo*PME*docx','protokol':'WZOR_protokol*PME*docx'}
manifest={}
for kind,pattern in SOURCES.items():
 source=Path(glob.glob(str(Path.home()/'Downloads'/pattern))[0]); src=source.read_bytes()
 z=zipfile.ZipFile(source); parts={i.filename:z.read(i.filename) for i in z.infolist()}; original=parts['word/document.xml']; root=E.fromstring(original); ps=root.findall('.//w:p',NS); slots=[]
 def token(key): return '{{'+key+'}}'
 def fill(i,key,append=False,breakline=False):
  p=ps[i]; old=''.join(p.itertext())
  # Retain paragraph and character properties, including legal text's direct formatting.
  runs=p.findall('w:r',NS); seed=next((r for r in runs if r.find('w:rPr',NS) is not None),None)
  if not append:
   for t in p.findall('.//w:t',NS): t.text=''
  r=E.SubElement(p,W+'r')
  if seed is not None: r.append(deepcopy(seed.find('w:rPr',NS)))
  else:
   props=E.SubElement(r,W+'rPr'); fonts=E.SubElement(props,W+'rFonts')
   for script in ('ascii','hAnsi','eastAsia','cs'): fonts.set(W+script,'Calibri')
   for tag in ('sz','szCs'): E.SubElement(props,W+tag).set(W+'val','20')
  if breakline: E.SubElement(r,W+'br')
  t=E.SubElement(r,W+'t'); t.set('{http://www.w3.org/XML/1998/namespace}space','preserve'); t.text=token(key)
  slots.append({'paragraph':i,'key':key,'mode':'append' if append else 'replace','source_text':old})
 if kind in ('dnsh','protokol'):
  off=0 if kind=='dnsh' else 2
  for i,key in {7:'firstName',11:'province',14:'commune',17:'street',28:'postalCode',25:'plotNumber'}.items(): fill(i+off,key)
  for i,key in {8:'lastName',12:'county',15:'city',18:'buildingNumber',19:'apartmentNumber',29:'postOffice'}.items(): fill(i+off,key,True,True)
  # Replace only the circle marker; preserve the statement following it.
  for i,key in {20:'noStreetMark',23:'noApartmentMark',24:'noBuildingMark'}.items():
   p=ps[i+off]
   for t in p.findall('.//w:t',NS):
    if '⃝' in (t.text or ''):
     t.text=t.text.replace('⃝',token(key)); slots.append({'paragraph':i+off,'key':key,'mode':'circle'}); break
  for i,key in ((35,'scopeSet'),(39,'scopeStorage'),(43,'scopeHeat')) if kind=='dnsh' else ((54,'scopeSet'),(58,'scopeStorage'),(62,'scopeHeat')): fill(i,key)
 if kind=='pelnomocnictwo':
  fill(5,'signingPlaceDate')
  for i,key in {8:'fullName',9:'identityNumber',10:'email',11:'bankAccount',13:'attorneyName',14:'attorneyPesel',15:'attorneyEmployer'}.items():
   # Keep the label, replace the dotted line across its original runs.
   p=ps[i]; text=''.join(t.text or '' for t in p.findall('.//w:t',NS)); label=text.split(':')[0]+': ' if ':' in text else '***zatrudnionej '
   for t in p.findall('.//w:t',NS): t.text=''
   label_node=p.findall('.//w:t',NS)[0]; label_node.text=label
   label_node.set('{http://www.w3.org/XML/1998/namespace}space','preserve')
   fill(i,key,True)
 if kind=='protokol':
  fill(36,'contractorName'); fill(37,'contractorAddress'); fill(38,'contractorNipLabel')
  # Keep the self-installation declaration but replace its ambiguous circles with explicit answers.
  p=ps[43]; ts=p.findall('.//w:t',NS)
  for t in ts:
   if 'TAK' in (t.text or '') or 'NIE' in (t.text or '') or '⃝' in (t.text or ''): t.text=''
  fill(43,'selfInstallationAnswer',True)
  storage_fields=['Cost','InstallDate','ConnectionDate','Capacity','Power','ModuleCount','Country','Manufacturer','Model']
  for i,suffix in zip([69,75,81,86,93,97,101,105,109],storage_fields): fill(i,'set'+suffix)
  for i,suffix in zip([185,191,197,203,207,211,219,215,225],storage_fields): fill(i,'storage'+suffix)
  for n in range(1,11): fill(117+n*3,'setSerial'+str(n)); fill(233+n*4,'storageSerial'+str(n))
  for i,key in {153:'inverterCountry',159:'inverterManufacturer',163:'inverterModel',169:'inverterSerial',173:'oldInverterSerial',178:'setIsland',282:'storageIsland',288:'heatCost',294:'heatCapacity',298:'heatPower',304:'heatClass',308:'heatManufacturer',312:'heatCountry',318:'heatModel',333:'heatSerial',337:'heatInstallDate',346:'heatAutoconsumption',357:'emsInverter',362:'emsController',367:'emsExternal',372:'emsManufacturer',377:'emsName',381:'cyberInformed',397:'etsiInformed'}.items(): fill(i,key)
  for i,key in {276:'storageContractor',277:'storageSelf',342:'heatContractor',343:'heatSelf'}.items(): fill(i,key)
  for n in range(1,8): fill(322+n,'heatType'+str(n),True)
  # More than ten modules: clone the last official serial row, maintaining the source grid and typography.
  for prefix,last in [('set',147),('storage',273)]:
   tr=ps[last].getparent().getparent(); parent=tr.getparent(); at=parent.index(tr)
   extra=E.Comment('EXTRA_'+prefix+'_SERIAL_ROWS'); parent.insert(at+1,extra)
 parts['word/document.xml']=E.tostring(root,xml_declaration=True,encoding='UTF-8',standalone=True)
 (OUT/(kind+'-source.docx')).write_bytes(src)
 with zipfile.ZipFile(OUT/(kind+'.docx'),'w',zipfile.ZIP_DEFLATED) as dst:
  for name,data in parts.items(): dst.writestr(name,data)
 manifest[kind]={'source':str(source),'sha256':hashlib.sha256(src).hexdigest(),'pages':{'dnsh':2,'pelnomocnictwo':2,'protokol':7}[kind],'slots':slots,'preserve_parts':{k:hashlib.sha256(v).hexdigest() for k,v in parts.items() if k!='word/document.xml'},'sections':[E.tostring(s).decode() for s in root.findall('.//w:sectPr',NS)]}
(OUT/'template-manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2))
print('Prepared',len(manifest),'PME2 templates')

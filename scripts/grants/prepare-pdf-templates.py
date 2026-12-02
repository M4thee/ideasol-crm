"""Compile official DOCX layout into server-side PDF templates and measured fill rectangles.
Development only: bundled LibreOffice, lxml, PyMuPDF. Runtime conversion is not needed.
"""
from pathlib import Path
from lxml import etree as E
from copy import deepcopy
import zipfile, re, json, subprocess, os, sys
ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT/'tmp/dotacje/pdf-deps'))
import fitz
OUT=ROOT/'assets/grants/pme2'; TMP=ROOT/'tmp/dotacje/pdf-compiler'; TMP.mkdir(parents=True,exist_ok=True)
W='{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'; NS={'w':W[1:-1]}
SOFFICE=Path.home()/'.cache/codex-runtimes/codex-primary-runtime/dependencies/bin/override/soffice'
variants=[('dnsh',None),('pelnomocnictwo',None),('protokol',None),('protokol','set'),('protokol','storage')]
maps={}
for kind,extended in variants:
 name=kind+('-'+extended+'-extended' if extended else '')
 z=zipfile.ZipFile(OUT/(kind+'.docx')); parts={i.filename:z.read(i.filename) for i in z.infolist()}; root=E.fromstring(parts['word/document.xml'])
 if extended:
  rows=root.findall('.//w:tr',NS); last=next(r for r in rows if '{{'+extended+'Serial10}}' in ''.join(r.itertext()))
  parent=last.getparent(); at=parent.index(last)
  for n in range(11,31):
   row=deepcopy(last)
   for t in row.findall('.//w:t',NS):
    if t.text: t.text=t.text.replace('{{'+extended+'Serial10}}','{{'+extended+'Serial'+str(n)+'}}').replace('1.10.10','1.10.'+str(n)).replace('10.10','10.'+str(n)).replace('10. Numer seryjny',str(n)+'. Numer seryjny')
   # Word may split row numbers across runs; replace their combined paragraph text.
   for p in row.findall('.//w:p',NS):
    texts=p.findall('.//w:t',NS);value=''.join(t.text or '' for t in texts)
    replacements={'1.10.10':'1.10.'+str(n),'10.10':'10.'+str(n),'10. Numer seryjny':str(n)+'. Numer seryjny'}
    if value in replacements:
     for t in texts:t.text=''
     texts[0].text=replacements[value]
   parent.insert(at+n-10,row)
 if kind=='protokol':
  # The contractor signature cell is the third cell in the first declaration row.
  table=root.findall('.//w:tbl',NS)[8]
  cell=table.findall('w:tr',NS)[1].findall('w:tc',NS)[2]
  p=E.SubElement(cell,W+'p');r=E.SubElement(p,W+'r');E.SubElement(r,W+'t').text='{{contractorSignature}}'
 # Contractor choices need three readable lines, including the fixed NIP.
 for cell in root.findall('.//w:tc',NS):
  if not any('{{'+k+'}}' in ''.join(cell.itertext()) for k in ('storageContractor','heatContractor')): continue
  for p in cell.findall('w:p',NS):
   props=p.find('w:pPr',NS)
   if props is None: props=E.Element(W+'pPr');p.insert(0,props)
   for key in ('numPr','ind','jc'):
    for child in props.findall(W+key):props.remove(child)
   num=E.SubElement(props,W+'numPr');E.SubElement(num,W+'numId').set(W+'val','0')
   E.SubElement(props,W+'ind').set(W+'left','0')
   E.SubElement(props,W+'jc').set(W+'val','left')
  p=E.SubElement(cell,W+'p');r=E.SubElement(p,W+'r');E.SubElement(r,W+'t').text=' '
 markers={}
 for t in root.findall('.//w:t',NS):
  if not t.text: continue
  for match in list(re.finditer(r'\{\{([A-Za-z0-9]+)\}\}',t.text)):
   key=match.group(1); marker='Q%03d'%len(markers); markers[marker]=key
   t.text=t.text.replace(match.group(0),marker)
 # Ensure alignment positions do not depend on the placeholder length.
 for r in root.findall('.//w:r',NS):
  if any(t.text and re.search(r'Q\d{3}',t.text) for t in r.findall('w:t',NS)):
   props=r.find('w:rPr',NS)
   if props is None: props=E.Element(W+'rPr'); r.insert(0,props)
   for tag in ('sz','szCs'):
    el=props.find(W+tag)
    if el is None: el=E.SubElement(props,W+tag)
    el.set(W+'val','20')
 parts['word/document.xml']=E.tostring(root,xml_declaration=True,encoding='UTF-8',standalone=True)
 docx=TMP/(name+'.docx')
 with zipfile.ZipFile(docx,'w',zipfile.ZIP_DEFLATED) as dst:
  for k,v in parts.items():dst.writestr(k,v)
 env={**os.environ,'TMPDIR':'/private/tmp','TEMP':'/private/tmp','TMP':'/private/tmp'}
 subprocess.run([str(SOFFICE),'-env:UserInstallation=file://'+str(TMP/('lo-'+name)),'--headless','--convert-to','pdf','--outdir',str(TMP),str(docx)],check=True,env=env,stdout=subprocess.DEVNULL)
 pdf=fitz.open(TMP/(name+'.pdf'));slots=[]
 for pageIndex,page in enumerate(pdf):
  tables=page.find_tables(); cells=[fitz.Rect(c) for tb in tables.tables for c in tb.cells if c]
  for marker,key in markers.items():
   hits=page.search_for(marker)
   if not hits: continue
   if len(hits)!=1: raise Exception(f'{name}: duplicate marker {marker}')
   rect=hits[0]
   enclosing=sorted([c for c in cells if c.contains(rect.tl+(1,1)) and c.contains(rect.br+(-1,-1))],key=lambda c:c.get_area())
   cell=enclosing[0] if enclosing else None
   x=rect.x0;top=max(rect.y0,cell.y0+3) if cell else rect.y0
   right=(cell.x1-4) if cell else page.rect.width-55
   bottom=(cell.y1-2) if cell else rect.y1+2
   if cell and key in ('scopeSet','scopeStorage','scopeHeat','setIsland','storageIsland','heatAutoconsumption','emsInverter','emsController','emsExternal','cyberInformed','etsiInformed'):
    x=cell.x0+4;right=cell.x1-4
   if cell and key in ('storageContractor','heatContractor'):
    x=cell.x0+4;top=cell.y0+3;right=cell.x1-4;bottom=cell.y1-2
   if key.endswith('Mark') or key.startswith('heatType'):
    right=rect.x0+12;bottom=rect.y0+12
   if key=='selfInstallationAnswer':right=page.rect.width-45;bottom=rect.y0+15
   if key=='contractorName':
    # Use the empty contractor block, below its label, for the company stamp.
    top=rect.y0;bottom=cell.y1-4 if cell else rect.y1+40
   if key=='contractorSignature':
    # Merged table cell continues through subsequent rows: use the full signature column.
    table=next(tb for tb in tables.tables if fitz.Rect(tb.bbox).contains(rect.tl))
    right=table.bbox[2]-5;bottom=table.bbox[3]-5
   if key=='signingPlaceDate':x=325;right=page.rect.width-55
   slots.append({'key':key,'page':pageIndex,'rect':[round(x,2),round(top,2),round(right,2),round(bottom,2)],'markerRect':list(rect),'cell':list(cell) if cell else None})
   page.add_redact_annot(rect+(-.2,-.2,.2,.2),fill=False)
  page.apply_redactions(images=0,graphics=0,text=0)
 if len(slots)!=len(markers):
  found={s['key'] for s in slots};raise Exception(f'{name}: missing '+str(set(markers.values())-found))
 pdf.set_metadata({}); pdf.save(OUT/(name+'-blank.pdf'),garbage=4,deflate=True)
 maps[name]={'pages':len(pdf),'fields':slots}
 print(name,len(pdf),'pages',len(slots),'fields')
(OUT/'pdf-fields.json').write_text(json.dumps(maps,ensure_ascii=False,indent=2))

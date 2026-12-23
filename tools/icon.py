"""Generate the WITTERA Windows icon."""
from math import hypot
from pathlib import Path
import struct,zlib
def pixel(x,y):
    # A geometric double V with a short center stem
    u=abs(x)
    if -.49<=y<.49:
        outer=.765-(y+.49)*.342
        inner=max(0,(y+.11)*.29)
        gap=max(0,(.185-y)*.315)
        if inner<=u<=outer and abs(u-.274)>=gap:
            return (235,235,233,255)
    return (27,27,27,255) if hypot(max(0,u-.55),max(0,abs(y)-.55))<.44 else (0,0,0,0)
def png(n):
    def part(tag,s):return struct.pack('>I',len(s))+tag+s+struct.pack('>I',zlib.crc32(tag+s))
    def row(j):
        data=bytearray([0])
        for i in range(n):
            colors=[pixel((i+u)*2/n-1,(j+v)*2/n-1) for u in [.25,.75] for v in [.25,.75]]
            data.extend(sum(c)//4 for c in zip(*colors))
        return data
    return b'\x89PNG\r\n\x1a\n'+part(b'IHDR',struct.pack('>IIBBBBB',n,n,8,6,0,0,0))+part(b'IDAT',zlib.compress(b''.join(row(j) for j in range(n))))+part(b'IEND',b'')
path=Path('src-tauri/icons')
path.mkdir(exist_ok=True)
sizes=[16,24,32,48,64,128,256]
offset=6+16*len(sizes)
header=struct.pack('<HHH',0,1,len(sizes))
data=b''
for n in sizes:
    image=png(n)
    header+=struct.pack('<BBBBHHII',n%256,n%256,0,0,1,32,len(image),offset+len(data))
    data+=image
(path/'icon.ico').write_bytes(header+data)
(path/'icon.png').write_bytes(image)

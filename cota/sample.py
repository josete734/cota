"""Reproducible, generated detection dataset for exercising the full workflow offline."""
import io
import math
import random

from PIL import Image, ImageDraw

LABELS = ["Círculo", "Triángulo", "Cuadrado", "Estrella"]
COLORS = ["#f36031","#206c57","#305f8e","#ebb441","#a66390","#233939"]


def generate(ws):
    rng = random.Random(72)
    pid = ws.create("Formas · Sintético", LABELS)
    width,height=600,400
    for i in range(60):
        bg = rng.choice(["#f6eddc","#ecf1ed","#e0e9f4","#f6e5db"])
        canvas = Image.new("RGB",(width,height),bg)
        pen=ImageDraw.Draw(canvas)
        for x in range(i%20,width,20):
            for y in range(i%18,height,20):
                pen.point((x,y),fill="#abbcb2")
        boxes=[]
        count = 0 if i in (5,16,27,38,49,54) else rng.randint(2,5)
        for j,cell in enumerate(rng.sample(range(6),count)):
            label = rng.choices(LABELS,weights=[5,4,3,2])[0]
            r = rng.randint(18,84)
            x = cell%3*200+rng.randint(r,199-r)
            y = cell//3*200+rng.randint(r,199-r)
            color = rng.choice(COLORS)
            left,top,right,bottom = x-r,y-r,x+r,y+r
            if label==LABELS[0]:
                pen.ellipse((left,top,right,bottom),fill=color)
            elif label==LABELS[2]:
                pen.rectangle((left,top,right,bottom),fill=color)
            else:
                n=3 if label==LABELS[1] else 10
                angle=rng.random()*math.tau
                points=[]
                for k in range(n):
                    t=angle+math.tau*k/n
                    radius=r*(.48 if n==10 and k%2 else 1)
                    points.append((round(x+math.cos(t)*radius),round(y+math.sin(t)*radius)))
                pen.polygon(points,fill=color)
                xs,ys=zip(*points)
                left,top,right,bottom=min(xs),min(ys),max(xs),max(ys)
            boxes.append(dict(label=label,x=left/width,y=top/height,
                              w=(right-left+1)/width,h=(bottom-top+1)/height))
        data=io.BytesIO()
        canvas.save(data,"PNG")
        row=ws.add_image(pid,f"shape-{i+1:03}.png",data.getvalue(),
                         provenance=dict(provider="synthetic",title="Cota · seed 72"))
        sample=ws.image(row["id"])
        ws.review(row["id"],0,boxes,True,sample["split"])
    return pid

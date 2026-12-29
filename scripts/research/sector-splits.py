#!/usr/bin/env python3
"""Real F1 timing-sector split points for a circuit (#142), from OpenF1 (https://openf1.org, the live timing feed).

    python3 scripts/research/sector-splits.py <label> <session_key> [laps]

For the fastest clean laps of different drivers in the session (a race: session_key from
https://api.openf1.org/v1/sessions?year=2025&session_name=Race), takes the lap's start time and its S1 and S2 times
from /laps, and the car's position samples (/location, about 4 a second) over the lap, interpolated to the times the
sectors ended: the distance along the car's path at the end of S1 and S2, over the whole lap's path, is the fraction
of the lap. Prints JSON: [driver, lap, lap time, S1 end, S2 end, path length in 1/10 m] per lap; src/tracks/sectors.js
holds the median. A fraction is of the car's path, a few metres short of the centreline's, so good to about +-10 m.
"""
import json,sys,time,urllib.request,datetime,math
B='https://api.openf1.org/v1/'
def get(path,tries=6):
    for i in range(tries):
        try:
            with urllib.request.urlopen(B+path,timeout=60) as r: return json.load(r)
        except Exception as e:
            time.sleep(2+i*2)
    return None
def ts(x): return datetime.datetime.fromisoformat(x).timestamp()
def lapfracs(sk,drv,lap):
    t0=ts(lap['date_start']);dur=lap['lap_duration']
    a=datetime.datetime.fromtimestamp(t0-2,datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%S');b=datetime.datetime.fromtimestamp(t0+dur+2,datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%S')
    loc=get(f'location?session_key={sk}&driver_number={drv}&date%3E{a}&date%3C{b}')
    if not loc or len(loc)<50: return None
    T=[ts(r['date']) for r in loc];X=[r['x'] for r in loc];Y=[r['y'] for r in loc]
    cum=[0]
    for i in range(1,len(T)): cum.append(cum[-1]+math.hypot(X[i]-X[i-1],Y[i]-Y[i-1]))
    def at(t):
        if t<=T[0]: return 0
        for i in range(1,len(T)):
            if T[i]>=t:
                f=(t-T[i-1])/(T[i]-T[i-1]); return cum[i-1]+f*(cum[i]-cum[i-1])
        return cum[-1]
    s0=at(t0);s1=at(t0+lap['duration_sector_1']);s2=at(t0+lap['duration_sector_1']+lap['duration_sector_2']);s3=at(t0+dur)
    L=s3-s0
    if L<=0: return None
    return ((s1-s0)/L,(s2-s0)/L,L)
if __name__=='__main__':
    track,sk=sys.argv[1],int(sys.argv[2]);n=int(sys.argv[3]) if len(sys.argv)>3 else 5
    # fastest clean laps of a few drivers
    laps=[]
    for d in (1,4,16,44,81,63,55,12,14,18,23,10,22,27,31,87,5,6):
        r=get(f'laps?session_key={sk}&driver_number={d}')
        if r: laps+=r
        time.sleep(0.4)
    if not laps: print(track,'no laps');sys.exit()
    good=[l for l in laps if l.get('lap_duration') and l.get('duration_sector_1') and l.get('duration_sector_2') and l.get('date_start') and not l.get('is_pit_out_lap')]
    good.sort(key=lambda l:l['lap_duration'])
    seen=set();out=[]
    for l in good:
        if l['driver_number'] in seen: continue
        seen.add(l['driver_number'])
        r=lapfracs(sk,l['driver_number'],l)
        if r: out.append((l['driver_number'],l['lap_number'],round(l['lap_duration'],3))+tuple(round(v,4) for v in r))
        time.sleep(0.5)
        if len(out)>=n: break
    print(json.dumps({'track':track,'session':sk,'laps':out}))

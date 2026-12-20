const metric=(id,label,unit,min,max,decimals=0)=>({id,label,unit,min,max,decimals});
const control=(id,label,unit,min,max,step)=>({id,label,unit,min,max,step});
const item=(id,label)=>({id,label});
const temperature=metric('temperatura','Temperatura','°C',-20,65,1);
const humidity=metric('humedad','Humedad del aire','%',0,100,1);
const light=metric('luz','Iluminación','lx',0,90000);
const targetTemperature=control('temperatura','Temperatura objetivo','°C',10,35,0.5);
const targetHumidity=control('humedad','Humedad objetivo','%',30,90,1);
const targetLight=control('luz','Iluminación objetivo','lx',100,30000,100);
const commonEvents=[item('calor','Aumento de calor exterior'),item('puerta','Puerta abierta'),item('corte','Corte eléctrico')];
const commonActuators=[item('calefaccion','Calefacción'),item('enfriamiento','Refrigeración'),item('lampara','Iluminación artificial')];

export const PROFILES={
  invernadero:{
    name:'Invernadero 1',description:'Clima interior, iluminación y riego de una zona de cultivo simulada.',
    metrics:[temperature,humidity,metric('suelo','Humedad del sustrato','%',0,100,1),light],
    controls:[targetTemperature,targetHumidity,control('suelo','Humedad objetivo del sustrato','%',20,80,1),targetLight],
    events:[...commonEvents,item('sequia','Sustrato que se seca más rápido'),item('nubosidad','Nubosidad intensa')],
    actuators:[...commonActuators,item('ventilacion','Ventilación'),item('riego','Riego')],
    initial:{temperatura:24,humedad:68,suelo:55,luz:12500},
    defaults:{temperatura:25,humedad:65,suelo:55,luz:12000},
  },
};

const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
const annotate=(s,id,condition,title,description)=>{
  if(condition&&!s.conditions[id]){
    s.alerts.unshift({time:s.time,level:'warning',title,description});
  }else if(!condition&&s.conditions[id]){
    s.alerts.unshift({time:s.time,level:'success',title:'Restablecido: '+title,description:'La condición dejó de estar activa en la simulación.'});
  }
  s.conditions[id]=Boolean(condition);
  s.alerts=s.alerts.slice(0,100);
};
const copy=(s)=>({...s,values:{...s.values},setpoints:{...s.setpoints},actuators:{...s.actuators},activeEvents:[...s.activeEvents],alerts:s.alerts.map(a=>({...a})),conditions:{...s.conditions}});
export function createState(profileId){
  if(!Object.hasOwn(PROFILES,profileId))throw new RangeError('Ambiente desconocido');
  const p=PROFILES[profileId];
  return {profileId,time:0,values:{...p.initial},setpoints:{...p.defaults},
    actuators:Object.fromEntries(p.actuators.map(({id})=>[id,false])),
    activeEvents:[],mode:'histeresis',alerts:[],conditions:{}};
}
export function setSetpoint(state,id,n){
  const s=copy(state), c=PROFILES[s.profileId].controls.find(x=>x.id===id);
  if(c&&(typeof n==='number'||(typeof n==='string'&&n.trim()))&&Number.isFinite(Number(n)))
    s.setpoints[id]=clamp(Number((c.min+Math.round((Number(n)-c.min)/c.step)*c.step).toFixed(6)),c.min,c.max);
  return s;
}
export function setMode(state,mode){
  const s=copy(state);
  if(mode==='histeresis'||mode==='umbral')s.mode=mode;
  return s;
}
export function toggleEvent(state,id){
  const s=copy(state);
  if(PROFILES[s.profileId].events.some(e=>e.id===id))
    s.activeEvents=s.activeEvents.includes(id)?s.activeEvents.filter(x=>x!==id):[...s.activeEvents,id];
  return s;
}

export function step(state){
  const s=copy(state),p=PROFILES[s.profileId],v=s.values,b=s.setpoints,a=s.actuators;
  const greenhouse=s.profileId==='invernadero',chamber=s.profileId==='camara',office=s.profileId==='oficina';
  const event=(id)=>s.activeEvents.includes(id);
  const powered=!event('corte'),open=event('puerta');
  s.time++;
  // Each tick is one fictitious minute; clock starts at 08:00.
  const hour=((s.time+480)%1440)/60;
  const daylight=Math.max(0,Math.sin(Math.PI*(hour-6)/14));
  const daytime=hour>=7&&hour<20;
  const outdoor=17+12*daylight+(event('calor')?14:0);
  const outsideRH=64-17*daylight;
  const occupied=office?(event('reunion')?6:hour>=8&&hour<18?1:0):0;
  const sunlight=greenhouse?Math.round(daylight*(event('nubosidad')?3500:25000))
    :chamber?(open?450:0):Math.round(daylight*(event('persiana')?28:460));
  const below=(value,target,margin,wasOn)=>s.mode==='umbral'?value<target:wasOn?value<target+margin:value<target-margin;
  const above=(value,target,margin,wasOn)=>s.mode==='umbral'?value>target:wasOn?value>target-margin:value>target+margin;
  a.calefaccion=powered&&below(v.temperatura,b.temperatura,0.5,a.calefaccion);
  a.enfriamiento=powered&&!a.calefaccion&&above(v.temperatura,b.temperatura,0.5,a.enfriamiento);
  a.lampara=powered&&(office?occupied>0:daytime)&&below(sunlight,b.luz,office?25:300,a.lampara);

  if(greenhouse){
    a.ventilacion=powered&&above(v.humedad,b.humedad,2,a.ventilacion);
    a.riego=powered&&below(v.suelo,b.suelo,2,a.riego);
    v.suelo+=-(0.045+(event('sequia')?0.43:0)+0.075*daylight)+(a.riego?0.72:0);
  }
  if(chamber){
    a.humidificacion=powered&&below(v.humedad,b.humedad,2,a.humidificacion);
    a.deshumidificacion=powered&&!a.humidificacion&&above(v.humedad,b.humedad,2,a.deshumidificacion);
  }

  // Simplified first-order drift toward outside air + actuator impulses.
  v.temperatura+=(outdoor-v.temperatura)*(open?0.09:greenhouse?0.025:0.009)
    +(greenhouse?0.19*daylight:0)+occupied*0.035+(a.lampara?0.04:0)
    +(a.calefaccion?(greenhouse?0.62:0.42):0)-(a.enfriamiento?(greenhouse?0.75:0.53):0)
    +(a.ventilacion?(outdoor-v.temperatura)*0.023:0);
  v.humedad+=(outsideRH-v.humedad)*(open?0.1:a.ventilacion?0.07:0.012)
    +(greenhouse?0.20*daylight+(a.riego?0.28:0):0)
    +(a.humidificacion?1.5:0)-(a.deshumidificacion?1.35:0)-(event('seco')?0.85:0)+occupied*0.08;
  if(greenhouse&&a.ventilacion&&outsideRH>b.humedad)v.humedad-=0.45;
  v.luz=sunlight+(a.lampara?b.luz:0);
  if(office){
    v.ocupacion=occupied;
    v.consumo=powered?35+occupied*85+(a.calefaccion?1050:0)+(a.enfriamiento?780:0)+(a.lampara?67:0):0;
  }
  for(const m of p.metrics)v[m.id]=clamp(v[m.id],m.min,m.max);
  annotate(s,'corte',!powered,'Corte eléctrico','Los actuadores simulados están apagados.');
  annotate(s,'puerta',open,'Puerta abierta','Entra aire exterior y el ambiente pierde estabilidad.');
  annotate(s,'temperatura',Math.abs(v.temperatura-b.temperatura)>=3||(s.conditions.temperatura&&Math.abs(v.temperatura-b.temperatura)>2),
    'Temperatura fuera de objetivo','La diferencia con el objetivo alcanzó 3 °C.');
  if(greenhouse||chamber)annotate(s,'humedad',Math.abs(v.humedad-b.humedad)>=12||(s.conditions.humedad&&Math.abs(v.humedad-b.humedad)>9),
    'Humedad fuera de objetivo','La diferencia con el objetivo alcanzó 12 puntos porcentuales.');
  if(greenhouse)annotate(s,'suelo',v.suelo<b.suelo-10||(s.conditions.suelo&&v.suelo<b.suelo-7),
    'Sustrato seco','La humedad del sustrato cayó más de 10 puntos por debajo del objetivo.');
  return s;
}

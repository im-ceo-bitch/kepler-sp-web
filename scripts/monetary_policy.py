"""Public M-01 data and exact integer verification. Not consensus execution."""
from pathlib import Path
from hashlib import sha256
import json
ROOT=Path(__file__).resolve().parents[1]
REL='docs/tokenomics/MONETARY_POLICY_1.0.json'
PREFIX='/Spider%20Blockchain%20Whitepaper/'
PATH=ROOT/'Spider Blockchain Whitepaper'/REL
SHA='c2c6cdd3a3904f01d0e0eb95778d567e38adc587d78a2f2e4306ce7e937361a0'

def load_policy():
    raw=PATH.read_bytes()
    if sha256(raw).hexdigest()!=SHA: raise ValueError('M-01 v1.0 source hash mismatch')
    p=json.loads(raw)
    cap,genesis,reserve=(int(p[k]) for k in ('max_supply_atomic','genesis_supply_atomic','validator_reserve_atomic'))
    assert p['decimals']==9 and p['status']=='APPROVED_POLICY_NOT_ACTIVATED' and p['activation_allowed'] is False and p['arbitrary_mint'] is False
    assert cap==genesis+reserve and cap==9999999999000000000
    assert sum(int(a['amount_atomic']) for a in p['genesis_allocations'])==genesis
    assert sum(a['percent_of_max'] for a in p['genesis_allocations'])==75
    assert all(int(a['amount_atomic'])*100==cap*a['percent_of_max'] for a in p['genesis_allocations'])
    assert reserve*100==cap*25
    assert p['validator_reward_years']==15 and p['reward_decay_ratio']==[9,10]
    weights=[9**i*10**(14-i) for i in range(15)]
    cumul=[0]+[reserve*sum(weights[:i])//sum(weights) for i in range(1,16)]
    rewards=[b-a for a,b in zip(cumul,cumul[1:])]
    assert rewards==list(map(int,p['annual_reward_budget_atomic'])) and sum(rewards)==reserve
    assert p['fee_percent']=={'validators':90,'treasury':10,'burn':0}
    return p
POLICY=load_policy()

def fmt(n):
    unit=10**POLICY['decimals']; n=int(n)
    return f'{n//unit:,}.{n%unit:09d}'

NAMES={
 'community':('Community','Сообщество','Hamjamiyat'),
 'validators':('Validators','Валидаторы','Validatorlar'),
 'treasury':('Treasury',)*3,
 'team':('Team','Команда','Jamoa'),
 'founder':('Founder','Основатель','Asoschi'),
 'partners':('Partners','Партнёры','Hamkorlar'),
 'security':('Security','Безопасность','Xavfsizlik'),
}
ALLOCATIONS=[POLICY['genesis_allocations'][0],{'role':'validators','percent_of_max':25,'amount_atomic':POLICY['validator_reserve_atomic'],'vesting_years':15,'cliff_years':None},*POLICY['genesis_allocations'][1:]]

def allocation_details(t):
    rows=[]
    for item in ALLOCATIONS:
        role=item['role']; years=item['vesting_years']; cliff=item['cliff_years']; pct=item['percent_of_max']; amount=fmt(item['amount_atomic'])
        if role in ('community','treasury','partners','security'):
            period=t(f'Up to {years} years',f'До {years} лет',f'{years} yilgacha')
        else: period=t(f'{years} years',f'{years} лет',f'{years} yil')
        if cliff is not None: period+=' · '+t(f'{cliff} year cliff',f'Cliff {cliff} '+('год' if cliff==1 else 'года'),f'{cliff} yil cliff')
        elif role=='validators': period+=' · '+t('Future rewards','Будущие награды','Kelajak mukofotlari')
        else: period+=' · '+t('Cliff not specified','Cliff не указан','Cliff belgilanmagan')
        rows.append(f'<div class="policy-allocation-row"><div><strong>{t(*NAMES[role])}</strong><span>{pct}%</span></div><div class="policy-amount">{amount} SPD</div><p>{period}</p><div class="policy-track"><i style="width:{pct}%"></i></div></div>')
    return '<div class="policy-allocations">'+''.join(rows)+'</div>'

def policy_links(a):
    return '<div class="reader-actions">'+a('/whitepaper-policy.html',('Read the specification','Читать спецификацию','Spetsifikatsiyani o‘qish'),'pill primary')+a(PREFIX+REL,('Policy JSON','JSON политики','Siyosat JSON'),'pill secondary')+'</div>'

def resource_card(card,a):
    return card(('Monetary Protocol 1.0',)*3,('Approved 11 December 2026 · M-01 · Not activated. Original Russian specification and machine-readable JSON.','Утверждён 11 декабря 2026 · M-01 · Не активирован. Оригинальная спецификация на русском и машиночитаемый JSON.','2026-yil 11-dekabrda tasdiqlangan · M-01 · Ishga tushirilmagan. Asl ruscha spetsifikatsiya va mashina o‘qiydigan JSON.'),'book',policy_links(a),cls='wide')

def status_cards(card,t):
    pending=[
        ('On-chain vesting and beneficiary registry','On-chain вестинг и реестр получателей','On-chain vesting va oluvchilar reyestri'),
        ('Reward epochs and eligible validator distribution','Эпохи наград и распределение между допущенными валидаторами','Mukofot davrlari va mos validatorlar o‘rtasida taqsimlash'),
        ('Staking and slashing','Staking и slashing','Staking va slashing'),
        ('Fee settlement','Расчёт и распределение комиссий','Komissiyalarni hisoblash va taqsimlash'),
        ('Treasury multisig and custody','Treasury multisig и хранение','Treasury multisig va saqlash'),
        ('Independent consensus and recovery tests','Независимые тесты консенсуса и восстановления','Mustaqil konsensus va tiklash sinovlari'),
        ('Wallet and gateway network pinning','Привязка Wallet и gateway к сети','Wallet va gatewayni tarmoqqa bog‘lash'),
        ('Public legal and security review','Публичная правовая проверка и проверка безопасности','Ommaviy huquqiy va xavfsizlik tekshiruvi')]
    assert [s[0].lower() for s in pending]==POLICY['pending']
    checklist='<ul class="policy-pending">'+''.join('<li>'+t(*s)+'</li>' for s in pending)+'</ul>'
    return card(('Activation pending','Активация не разрешена','Ishga tushirishga ruxsat yo‘q'),('The approved source sets activation_allowed to false. The following items remain pending in the supplied specification.','В утверждённом источнике activation_allowed = false. Следующие пункты остаются невыполненными согласно предоставленной спецификации.','Tasdiqlangan manbada activation_allowed = false. Quyidagi bandlar taqdim etilgan spetsifikatsiyada hali bajarilmagan.'),'shield',checklist,cls='wide')

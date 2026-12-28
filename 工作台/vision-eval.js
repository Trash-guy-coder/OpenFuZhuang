'use strict';
// D3 视觉建议状态区分与双设计师盲标评估器。
// 严格区分弃权、草稿、人工确认与人工更正；同款各视图不得跨训练/验证集；分母为零输出“无法估计”。
function makeVisionEvaluator(cat){
  const {assert}=cat;
  const classes=cat.tags.features;
  const canonical=list=>{
    assert(Array.isArray(list)&&list.every(k=>classes.includes(k)),'标签必须来自四类标准特征。');
    return classes.filter(k=>list.includes(k));
  };
  const sameSet=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i]);
  const ratio=(num,den)=>den===0?'无法估计':Math.round(10000*num/den)/10000;
  function classifyVisionState(card,edit=null,proposal=null){
    if(edit?.review?.draft)return 'draft';
    if(edit?.review&&!edit.review.draft){
      const final=edit.features||[];
      return sameSet(edit.review.suggested||[],final)&&final.length?'human_confirmed':'human_corrected';
    }
    if(card?.特征复核){
      const final=card.款式特征||[];
      return sameSet(card.特征复核.suggested||[],final)&&final.length?'human_confirmed':'human_corrected';
    }
    if(proposal){
      if(proposal.basis&&cat.tags.eligible(card)&&proposal.basis!==cat.tags.basis(card))return 'stale_invalidated';
      return proposal.features?.length?'proposed_pending':'abstain';
    }
    return cat.tags.eligible(card)?'abstain':'not_applicable';
  }
  function evaluateDoubleBlind({styles,predictions={},designerA={},designerB={},adjudicated={},trainStyles=[],valStyles=[],reviewSeconds={},annotationSource='',adjudicationVersion=''}){
    assert(Array.isArray(styles),'请提供待评估款号列表 styles。');
    const uniqueStyles=[...new Set(styles)];
    const trainSet=new Set(trainStyles),valSet=new Set(valStyles);
    const leaked=[...trainSet].filter(s=>valSet.has(s));
    assert(!leaked.length,'同款各视图不得跨训练集与验证集（发现跨集合款号：'+leaked.join('、')+'）。');
    if(trainSet.size||valSet.size)
      assert(uniqueStyles.every(s=>valSet.has(s)&&!trainSet.has(s)),'受评款号必须属于声明的验证集，不能混入训练款或其他款号。');
    const truth={},disagreements=[];
    for(const s of uniqueStyles){
      assert(Object.hasOwn(designerA,s)&&Object.hasOwn(designerB,s),'缺少两位设计师独立标注：'+s);
      const a=canonical(designerA[s]),b=canonical(designerB[s]);
      if(sameSet(a,b))truth[s]=a;
      else{
        disagreements.push(s);
        assert(Object.hasOwn(adjudicated,s),'双人标注存在分歧且尚未裁定：'+s);
        truth[s]=canonical(adjudicated[s]);
      }
    }
    let abstainedStyles=0;
    const perClass={};
    for(const k of classes)perClass[k]={tp:0,fp:0,fn:0,tn:0,support:0,predictedPositive:0};
    for(const s of uniqueStyles){
      const pred=canonical(predictions[s]||[]);
      const gold=truth[s];
      if(!pred.length)abstainedStyles++;
      for(const k of classes){
        const p=pred.includes(k),g=gold.includes(k),m=perClass[k];
        if(g)m.support++;
        if(p)m.predictedPositive++;
        if(p&&g)m.tp++;
        else if(p&&!g)m.fp++;
        else if(!p&&g)m.fn++;
        else m.tn++;
      }
    }
    const classesReport={};
    for(const k of classes){
      const m=perClass[k];
      classesReport[k]={
        support:m.support,
        predictedPositive:m.predictedPositive,
        tp:m.tp,fp:m.fp,fn:m.fn,
        precision:ratio(m.tp,m.predictedPositive),
        recall:ratio(m.tp,m.support)
      };
    }
    const times=uniqueStyles.map(s=>reviewSeconds[s]).filter(v=>typeof v==='number'&&Number.isFinite(v)&&v>=0);
    const splitVerified=!!(uniqueStyles.length&&trainSet.size&&valSet.size);
    const source=typeof annotationSource==='string'?annotationSource.trim():'';
    const version=typeof adjudicationVersion==='string'?adjudicationVersion.trim():'';
    const gaps=[!splitVerified&&'训练与验证划分未核验',times.length<uniqueStyles.length&&'复核计时不完整',
      !source&&'缺少标注来源',!version&&'缺少裁定版本',uniqueStyles.length<30&&'样本量不足 30 款'].filter(Boolean);
    const avgReviewSecondsPerStyle=times.length?Math.round(100*times.reduce((a,b)=>a+b,0)/times.length)/100:'无法估计';
    return {
      format:'openfuzhuang-vision-eval/1',
      totalStyles:uniqueStyles.length,timedStyles:times.length,timingCoverage:ratio(times.length,uniqueStyles.length),
      splitVerified,annotationSource:source||null,adjudicationVersion:version||null,practiceOnly:!!gaps.length,
      evidenceNotice:gaps.length?gaps.join('、')+'，仅作流程演练。':null,
      disagreementCount:disagreements.length,
      disagreementRate:ratio(disagreements.length,uniqueStyles.length),
      abstainedStyles,
      abstainRate:ratio(abstainedStyles,uniqueStyles.length),
      avgReviewSecondsPerStyle,
      classes:classesReport,
      smallSampleNotice:uniqueStyles.length<30?'样本量不足 30 款，仅作流程验证，不代表正式准确率估计。':null
    };
  }
  return {classifyVisionState,evaluateDoubleBlind};
}
if(typeof module!=='undefined')module.exports={makeVisionEvaluator};

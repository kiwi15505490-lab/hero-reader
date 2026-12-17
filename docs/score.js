/* Word error rate (substitutions, deletions and insertions); empty audio is never a zero. */
(function(root){
const common={"i'm":"i am","im":"i am","you're":"you are","youre":"you are","they're":"they are","we're":"we are","i'll":"i will","i've":"i have","he'll":"he will","we'll":"we will","won't":"will not","can't":"cannot","don't":"do not","didn't":"did not","it's":"it is","that's":"that is","i'd":"i would","gonna":"going to","wanna":"want to","let's":"let us","lets":"let us","doesn't":"does not","doesnt":"does not","isn't":"is not","aren't":"are not","he's":"he is","you've":"you have","we've":"we have"};
function words(t){return (t||'').toLowerCase().replace(/[’‘]/g,"'").replace(/\b100\s*(?:%|percent\b)/g,'one hundred percent').replace(/\bback[ -]up\b/g,'backup').replace(/\bred[ -]wing\b/g,'redwing').replace(/\bhains point\b/g,'haines point').replace(/\bcan not\b/g,'cannot').replace(/[a-z]+(?:'[a-z]+)*/g,w=>common[w]||w.replace(/'/g,'')).match(/[a-z0-9]+/g)||[]}
function detail(target,heard){
  const a=words(target),b=words(heard);
  if(!a.length||!b.length)return {points:null,wrong:[],a,b};
  const n=a.length,m=b.length,d=Array.from({length:n+1},()=>new Array(m+1).fill(0));
  for(let i=0;i<=n;i++)d[i][0]=i;
  for(let j=0;j<=m;j++)d[0][j]=j;
  for(let i=1;i<=n;i++)for(let j=1;j<=m;j++)d[i][j]=Math.min(d[i-1][j]+1,d[i][j-1]+1,d[i-1][j-1]+Number(a[i-1]!==b[j-1]));
  const wrong=[];let i=n,j=m;
  while(i>0||j>0){
    if(i>0&&j>0&&a[i-1]===b[j-1]&&d[i][j]===d[i-1][j-1]){i--;j--;continue;}
    if(i>0&&j>0&&d[i][j]===d[i-1][j-1]+1){wrong.push(i-1);i--;j--;continue;}
    if(i>0&&d[i][j]===d[i-1][j]+1){wrong.push(i-1);i--;continue;}
    j--;
  }
  return {points:Math.max(0,Math.round(100*(1-d[n][m]/n))),wrong:wrong.sort((x,y)=>x-y),a,b};
}
function score(target,heard){return detail(target,heard).points;}
root.HeroScore={words,detail,score};if(typeof module!=='undefined')module.exports=root.HeroScore;
})(typeof window!=='undefined'?window:globalThis);

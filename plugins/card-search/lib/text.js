'use strict';

// Only split the known, explicitly marked historical comparison format.
// Preserve the original desc for existing clients and expose structured sections.
function splitText(value) {
  const desc=String(value??'').replace(/\r\n?/g,'\n');
  const match=/^(【1103[^\n]*】|\[1103[^\n]*\])\n([\s\S]*?)\n-{30}\n(【[^\n]*】|\[[^\n]*\])\n([\s\S]*)$/.exec(desc);
  return match ? {activeText:match[2],comparisonText:match[4],activeHeader:match[1],comparisonHeader:match[3]} :
    {activeText:desc,comparisonText:null,activeHeader:null,comparisonHeader:null};
}
module.exports={splitText};

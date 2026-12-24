'use strict';

function objectMerge(...objs) {
  return objs
    .filter((obj) => obj !== undefined)
    .reduce((obj, b) => {
      const keys = Object.keys(b).filter((k) => k !== '__proto__' && b[k] !== undefined);

      keys.forEach((k) => {
        if (b[k] && obj[k] && typeof b[k] === 'object' && typeof obj[k] === 'object') {
          obj[k] = objectMerge(obj[k], b[k]);
        } else {
          obj[k] = b[k];
        }
      });
      return obj;
    }, {});
}

module.exports = objectMerge;

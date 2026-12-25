// Whether this Node is new enough to run the generator: ends with 0 when it
// is. Written in old JavaScript, for an old Node reads it too.
var v = process.versions.node.split(".");
process.exit(+v[0] > 22 || (+v[0] === 22 && +v[1] >= 21) ? 0 : 1);

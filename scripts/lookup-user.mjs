// One-time: prints the numeric id of @ngnchiikawa for X_USER_ID. Costs one user read ($0.010).
const token = process.env.X_BEARER_TOKEN;
if (!token) throw new Error("Set X_BEARER_TOKEN first");
const res = await fetch("https://api.x.com/2/users/by/username/ngnchiikawa", { headers: { Authorization: `Bearer ${token}` } });
console.log(res.status, await res.text());

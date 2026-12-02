/** Design copy for the permission-denied state: a salesperson opening an owner page. The server decided; this only shows it. */
export function OwnerOnly() {
  return (
    <section className="panel empty" style={{ margin: "40px auto", maxWidth: 520 }}>
      <h1 className="h1">Only the owner can open this</h1>
      <span className="small">Your role doesn’t include this page. Ask the owner if you need something from it.</span>
      {/* Salespeople are sent to the sales app before they get here; this is for roles without one. */}
      <form action="/sign-in/sign-out" method="post"><button type="submit" className="btn lime">Sign out</button></form>
    </section>
  );
}

function calculateTotal(items, taxRate, discount) {
  let subtotal = 0;
  for (const item of items) {
    subtotal += item.price * item.qty;
  }
  const discountAmount = subtotal * discount;
  const taxAmount = subtotal * taxRate;
  const total = subtotal - discountAmount + taxAmount;
  const formattedTotal = `${total.toFixed(2)}`;
  const label = `Total: ${formattedTotal}`;
  console.log(label);
  return total;
}

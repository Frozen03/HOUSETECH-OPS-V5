'use strict';
// Synthetic fields for positive HTTP issuance tests. Callers explicitly supply the customer.
module.exports=function issueFields(date){
  return {
    serviceDate:date, dueDate:date,
    settingsSnapshot:{companyName:'Demo',address:'Test',post:'Test',companyVat:'SI12345678',iban:'SI56000000000000000'}
  };
};

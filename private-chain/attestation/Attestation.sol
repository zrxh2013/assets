// SPDX-License-Identifier: MIT
pragma solidity ^0.8.21;

contract Attestation {
    address public owner;
    constructor() { owner = msg.sender; }

    // 0:金额(indexed) 1:付款地址(indexed) 2:收款地址(indexed) data:确权案号
    event Attest(uint256 indexed amount, address indexed payer, address indexed payee, string data);

    function attest(uint256 amount, address payer, address payee, string calldata data) external {
        require(msg.sender == owner, "only owner");
        emit Attest(amount, payer, payee, data);
    }
}

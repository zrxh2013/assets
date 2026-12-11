// SPDX-License-Identifier: MIT
pragma solidity ^0.8.21;

/// @title PTAH20
/// @notice 最小 TRC-20：名称/符号/精度/总量在部署时确定，全部初始供应铸给部署者
contract PTAH20 {
    string public name;
    string public symbol;
    uint8 public immutable decimals;
    uint256 public totalSupply;
    address public owner;

    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    constructor(
        string memory name_,
        string memory symbol_,
        uint8 decimals_,
        uint256 initialSupply
    ) {
        require(initialSupply > 0, "zero supply");
        name = name_;
        symbol = symbol_;
        decimals = decimals_;
        owner = msg.sender;
        totalSupply = initialSupply;
        balanceOf[msg.sender] = initialSupply;
        emit Transfer(address(0), msg.sender, initialSupply);
    }

    function transfer(address to, uint256 value) external returns (bool) {
        _transfer(msg.sender, to, value);
        return true;
    }

    function approve(address spender, uint256 value) external returns (bool) {
        allowance[msg.sender][spender] = value;
        emit Approval(msg.sender, spender, value);
        return true;
    }

    /// @notice 批量转账：一次交易向多个地址转不同数量（数量单位=最小单位）
    function batchTransfer(address[] calldata to, uint256[] calldata amounts) external returns (bool) {
        require(to.length == amounts.length, "length mismatch");
        uint256 total;
        for (uint256 i; i < to.length; ++i) {
            total += amounts[i];
        }
        uint256 bal = balanceOf[msg.sender];
        require(bal >= total, "balance");
        unchecked {
            balanceOf[msg.sender] = bal - total;
        }
        for (uint256 i; i < to.length; ++i) {
            require(to[i] != address(0), "zero address");
            balanceOf[to[i]] += amounts[i];
            emit Transfer(msg.sender, to[i], amounts[i]);
        }
        return true;
    }

    function transferFrom(address from, address to, uint256 value) external returns (bool) {
        uint256 allowed = allowance[from][msg.sender];
        require(allowed >= value, "allowance");
        if (allowed != type(uint256).max) {
            allowance[from][msg.sender] = allowed - value;
        }
        _transfer(from, to, value);
        return true;
    }

    function _transfer(address from, address to, uint256 value) private {
        require(to != address(0), "zero address");
        uint256 bal = balanceOf[from];
        require(bal >= value, "balance");
        unchecked {
            balanceOf[from] = bal - value;
        }
        balanceOf[to] += value;
        emit Transfer(from, to, value);
    }
}

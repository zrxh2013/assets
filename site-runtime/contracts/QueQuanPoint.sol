// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// 确权积分 QZJP：1 积分锚定兑换地址内 1 枚确权结算代币
/// 仅 owner 可 mint（监听器按真实兑换量铸造），owner 可 burn 冲销
contract QueQuanPoint {
    string public name = "QueQuan Point";
    string public symbol = "QZJP";
    uint8 public decimals = 6;
    uint256 public totalSupply;
    address public owner;

    mapping(address => uint256) private _bal;
    mapping(address => mapping(address => uint256)) private _allow;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed o, address indexed s, uint256 v);

    constructor() { owner = msg.sender; }

    modifier onlyOwner() { require(msg.sender == owner, "not owner"); _; }

    function balanceOf(address a) external view returns (uint256) { return _bal[a]; }
    function allowance(address o, address s) external view returns (uint256) { return _allow[o][s]; }

    function transfer(address to, uint256 v) external returns (bool) {
        require(_bal[msg.sender] >= v, "insufficient");
        _bal[msg.sender] -= v;
        _bal[to] += v;
        emit Transfer(msg.sender, to, v);
        return true;
    }

    function approve(address s, uint256 v) external returns (bool) {
        _allow[msg.sender][s] = v;
        emit Approval(msg.sender, s, v);
        return true;
    }

    function transferFrom(address f, address t, uint256 v) external returns (bool) {
        uint256 a = _allow[f][msg.sender];
        require(a >= v && _bal[f] >= v, "insufficient");
        if (a != type(uint256).max) _allow[f][msg.sender] = a - v;
        _bal[f] -= v;
        _bal[t] += v;
        emit Transfer(f, t, v);
        return true;
    }

    /// 仅 owner：按真实兑换量铸造，总量恒等储备
    function mint(address to, uint256 v) external onlyOwner {
        totalSupply += v;
        _bal[to] += v;
        emit Transfer(address(0), to, v);
    }

    /// 仅 owner：冲销（仅限测试期或回收场景，从 owner 余额销毁）
    function burn(uint256 v) external onlyOwner {
        require(_bal[owner] >= v, "insufficient");
        totalSupply -= v;
        _bal[owner] -= v;
        emit Transfer(owner, address(0), v);
    }
}
